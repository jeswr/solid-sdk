// AUTHORED-BY Claude Opus 5.6
/**
 * Answers a question from the items of a pod, with rules and word counts only: no model, no
 * network, no clock but the one it is given. Whatever a sentence states comes from its sources.
 */

import {
  affording,
  cardOwed,
  groupBudget,
  outAndIn,
  overdrawn,
  paidTo,
  refund,
  upcomingBills,
} from "./answers/bills.js";
import { type Answerer, about, having, occurrence, type Question } from "./answers/common.js";
import { compared, comparison, difference, versus, without } from "./answers/compare.js";
import { awaited, lastContact, replied, wroteBack } from "./answers/contact.js";
import { busiest, lastTime } from "./answers/days.js";
import { bestDay, mood } from "./answers/diary.js";
import {
  attends,
  calledOff,
  hoursWorked,
  inherits,
  leaders,
  moneyFrom,
  myPeople,
  owed,
  partOf,
  restOfDay,
  toBuy,
} from "./answers/everyday.js";
import { attribute, covered, missingAttribute, owned, reachable, who } from "./answers/facts.js";
import { fixtures } from "./answers/fixtures.js";
import { clashes, clashing, companions, gaps, leaving, whereabouts } from "./answers/gaps.js";
import { conditions, jabs, medicines, overview, readings, workouts } from "./answers/health.js";
import { invoices } from "./answers/invoices.js";
import { listening, songs } from "./answers/listening.js";
import { done, list, tasks, topic } from "./answers/lists.js";
import {
  cookable,
  cooking,
  eaten,
  eatenAt,
  ingredients,
  lastEaten,
  planned,
} from "./answers/meals.js";
import { messages, unanswered } from "./answers/messages.js";
import { balances, MONEY_WORDS, payer, spending } from "./answers/money.js";
import { backWith, isOff, saidWhen, whoHas } from "./answers/notices.js";
import { ended, linesOf } from "./answers/passage.js";
import { bringing, gifts, news, priorities, shopping, whatIs, wishes } from "./answers/plan.js";
import { averages, billDay, moved, owing, regulars, topDay, topPayees } from "./answers/rates.js";
import { newestOne, whereIs, worked } from "./answers/recent.js";
import { said as inOtherWords } from "./answers/said.js";
import { aboutAsk, command, myself, shared } from "./answers/self.js";
import { cells, namedSheet } from "./answers/sheets.js";
import { CANCELLED, shifts } from "./answers/shifts.js";
import { ages, isOn, state, toRing, whoDoes } from "./answers/state.js";
import { superseded } from "./answers/superseded.js";
import { symptoms } from "./answers/symptoms.js";
import { contents, excerpt, guide, pointer } from "./answers/text.js";
import { ticks } from "./answers/ticks.js";
import {
  agenda,
  around,
  arrival,
  company,
  edge,
  howLong,
  howOften,
  next,
  order,
  venue,
  when,
  where,
  whole,
} from "./answers/times.js";
import { trends } from "./answers/trends.js";
import { expiring, inWallet } from "./answers/wallet.js";
import { isWary } from "./answers/wary.js";
import { Calendar, daysBetween, onDay, writingIn } from "./calendar.js";
import { Claims } from "./claims.js";
import { Corpus, type Entry, fact } from "./corpus.js";
import { DOES, followingShape, swapped, written } from "./following.js";
import type { AnswerOptions, PodAnswer, PodItem } from "./items.js";
import { measured, measureOf } from "./measures.js";
import { capital, clean, dueOf, isOver, join, listed, quote, titleOf } from "./phrases.js";
import { type Reading, read } from "./reading.js";
import { byName, inTrip, plainly, rephrased } from "./rephrase.js";
import { fold, introduces, isStop, stem, stems, words } from "./words.js";

const MAX_QUESTION = 2000;

/** Most specific first. Each one leaves a question that it does not understand to the next. */
const ANSWERERS: readonly Answerer[] = [
  // These match a whole question, so nothing that another one answers gets to them.
  aboutAsk,
  myself,
  command,
  shared,
  hoursWorked,
  isOff,
  backWith,
  saidWhen,
  whoHas,
  fixtures,
  invoices,
  shifts,
  moneyFrom,
  owed,
  myPeople,
  leaders,
  inherits,
  toBuy,
  partOf,
  restOfDay,
  attends,
  calledOff,
  gaps,
  clashes,
  clashing,
  whereabouts,
  leaving,
  companions,
  priorities,
  news,
  bringing,
  shopping,
  gifts,
  wishes,
  replied,
  wroteBack,
  awaited,
  lastContact,
  upcomingBills,
  affording,
  overdrawn,
  cardOwed,
  groupBudget,
  outAndIn,
  refund,
  paidTo,
  expiring,
  inWallet,
  newestOne,
  worked,
  whereIs,
  bestDay,
  planned,
  cookable,
  eaten,
  lastEaten,
  eatenAt,
  ingredients,
  cooking,
  ages,
  whoDoes,
  toRing,
  isOn,
  state,
  listening,
  songs,
  symptoms,
  medicines,
  conditions,
  jabs,
  readings,
  workouts,
  overview,
  trends,
  whatIs,
  ticks,
  namedSheet,
  arrival,
  balances,
  covered,
  attribute,
  missingAttribute,
  reachable,
  payer,
  owing,
  moved,
  topDay,
  topPayees,
  averages,
  regulars,
  spending,
  howLong,
  howOften,
  busiest,
  mood,
  who,
  unanswered,
  messages,
  next,
  done,
  tasks,
  owned,
  edge,
  agenda,
  venue,
  company,
  when,
  lastTime,
  billDay,
  where,
  missingAttribute,
  cells,
  contents,
  guide,
  list,
  topic,
  excerpt,
];

interface Indexed {
  readonly key: string;
  readonly corpus: Corpus;
}
/** The last index of each list of items: several questions are usually asked of one reading. */
const indexed = new WeakMap<readonly PodItem[], Indexed>();
function corpusOf(items: readonly PodItem[], options: AnswerOptions): Corpus {
  // Only the days that times fall on are in the index, so it outlives the moment it was made.
  const key = `${options.timeZone ?? ""}|${options.owner ?? ""}|${items.length}`;
  const known = indexed.get(items);
  const calendar = new Calendar(options.now, options.timeZone);
  const corpus = new Corpus(
    items,
    calendar,
    options.owner,
    known?.key === key ? known.corpus : undefined,
  );
  indexed.set(items, { key, corpus });
  return corpus;
}

/**
 * An email from a stranger who wants card details answers no question about money or dates. When it
 * is itself what was asked about, it is shown with a warning.
 */
function warily(
  question: string,
  corpus: Corpus,
  answerFrom: (corpus: Corpus) => PodAnswer,
): PodAnswer {
  const all = standing(question, corpus, answerFrom);
  const wary = all.sources.filter((item) => isWary(item, corpus));
  if (!wary.length) return all;
  const asked = tidied(question);
  const said = new Set(corpus.stemsOf(asked));
  const isMeant =
    /\b(?:e-?mails?|messages?|mail|inbox|unread|wrote|written|says?|said)\b/iu.test(asked) ||
    wary.some(({ title }) => corpus.stemsOf(title).filter((term) => said.has(term)).length > 1);
  const others = corpus.entries.flatMap(({ item }) => (wary.includes(item) ? [] : [item]));
  const rest = standing(question, new Corpus(others, corpus.calendar, corpus.owner), answerFrom);
  const one = wary.length === 1;
  const names = listed(wary.map((item) => quote(titleOf(item), 100)));
  const why = `${one ? "it asks" : "they ask"} for card details, a password or the like, and I can't check who sent ${one ? "it" : "them"}`;
  if (isMeant && !(all.kind === "excerpt" && isFound(rest)))
    return { ...all, text: `${all.text} Be careful with ${names}: ${why}.` };
  if (isFound(rest) || (rest.kind === "excerpt" && !rest.unchecked)) return rest;
  // "Your pod has nothing about a refund" would not be true.
  const from = listed([...new Set(wary.map((item) => clean(item.from ?? "", 80)))]);
  return {
    kind: "excerpt",
    text: `The only thing I found is ${names}, from ${from}. Be careful: ${why}.`,
    sources: wary,
    ...(all.understood ? { understood: all.understood } : {}),
  };
}

/** What is cancelled is not on, whatever is asked about it. */
function standing(
  question: string,
  corpus: Corpus,
  answerFrom: (corpus: Corpus) => PodAnswer,
): PodAnswer {
  const all = answerFrom(corpus);
  const isCancelled = (item: PodItem) =>
    ["event", "booking", "trip"].includes(item.kind) && CANCELLED.test(item.title);
  const off = all.sources.filter(isCancelled);
  if (!off.length) return all;
  const past = read(tidied(question), corpus).past;
  const others = corpus.entries.flatMap(({ item }) => (isCancelled(item) ? [] : [item]));
  const rest = answerFrom(new Corpus(others, corpus.calendar, corpus.owner));
  // What was not an answer is no more of one for being cancelled, unless it was asked for by name.
  if (!isClear(all) || CLUELESS.test(all.text)) {
    const said = new Set(corpus.stemsOf(question));
    const isNamed = off.some(
      ({ title }) => corpus.stemsOf(title).filter((term) => said.has(term)).length > 1,
    );
    const says = isClear(rest) && !LOST.test(rest.text) && !UNKNOWN.test(rest.text);
    if (says || !isNamed) return rest;
  }
  // "Did I go to yoga?" is not about the one next week.
  if (
    past &&
    off.every((item) =>
      corpus.entryOf(item)?.spans.every(({ start }) => start.at > corpus.calendar.now.at),
    )
  )
    return rest;
  if (/\bcancel|\bcalled off\b|\bpostpone|\bmoved\b/iu.test(question)) return all;
  const { today } = corpus.calendar;
  const notes = off.slice(0, 3).map((item) => {
    const spans = corpus.entryOf(item)?.spans ?? [];
    const span = spans.find((one) => !isOver(one, corpus)) ?? spans.at(-1);
    const word = /postponed/iu.test(item.title) ? "postponed" : "cancelled";
    const name = clean(item.title, 160)
      .replace(CANCELLED, "")
      .replace(/^[\s:–-]+|[\s:–-]+$/gu, "");
    return `${quote(name || item.title, 80)}${span ? ` ${onDay(span.start.day, today)}` : ""} is ${word}.`;
  });
  const says =
    isClear(rest) &&
    !/^(?:I found nothing like that|No\. )/u.test(rest.text) &&
    !CLUELESS.test(rest.text) &&
    !UNKNOWN.test(rest.text);
  return says
    ? { ...rest, text: `${rest.text} ${notes.join(" ")}`, sources: [...rest.sources, ...off] }
    : {
        kind: "fact",
        text: notes.join(" "),
        sources: off,
        ...(all.understood ? { understood: all.understood } : {}),
      };
}

/** An answer that says nothing about the pod, so what comes nearest is worth showing instead. */
const CLUELESS = /^(?:I couldn't find an answer|I didn't understand)/u;

export function answerQuestion(
  question: string,
  items: readonly PodItem[],
  options: AnswerOptions,
): PodAnswer {
  const corpus = corpusOf(items, options);
  return writingIn(options.locale, () => {
    const after =
      options.after && (plainly(tidied(options.after), corpus)?.question ?? options.after);
    const first = warily(question, corpus, (from) => {
      const led = following(question, after, from);
      const found =
        (led && isFound(led) ? undefined : detail(question, after, from)) ??
        led ??
        unnamed(question, from) ??
        pointed(question, after, solve(question, from), from);
      return CLUELESS.test(found.text)
        ? (pointer(from, read(tidied(question), from)) ?? found)
        : found;
    });
    const answer = superseded(question, first, corpus);
    const followUps = follow(answer, answer.asked ?? question, corpus);
    return followUps.length ? { ...answer, followUps } : answer;
  });
}

const PLACE = /^where(?: (?:is|was) (?:it|that|this))?$/iu;
const REFERENCE =
  /^(?:what(?:'s|s| is) )?(?:the |my |our |its )?(?:booking |order )?(?:ref|reference|booking)(?: (?:number|no|code))?$/iu;
const BRING =
  /^what (?:do|should|must) (?:i|we|they) (?:need to |have to )?(?:bring|take|wear)(?: with (?:me|us))?$/iu;
const PAY_BY =
  /^(?:when|by when) (?:do|must|should) (?:i|we) (?:have to |need to )?pay(?: it| for it| that)?(?: by)?$/iu;
const HOW_MUCH = /^how much (?:is|was) (?:it|that)(?: for)?$/iu;
const WHO_IS = /^who(?:'s|s| is) (?:the|their|his|her) (\p{L}{3,20})$/iu;
const CHANGED =
  /^(?:is|was) (?:that|it) (?:up|down|more|less|higher|lower|better|worse) (?:from|than|on|since) (?:in )?(.{3,30})$/iu;
/**
 * "Where?", "What do I need to bring?" and "Who's the teacher?" are about what the last answer was
 * about. What it says of that is all there is to answer with.
 */
function detail(
  question: string,
  after: string | undefined,
  corpus: Corpus,
): PodAnswer | undefined {
  const asked = tidied(question)
    .replace(/^(?:(?:and|so|ok|okay)\b[\s,]*)+/iu, "")
    .replace(/[\s?.!]+$/u, "");
  const which = [PLACE, REFERENCE, BRING, PAY_BY, HOW_MUCH, WHO_IS, CHANGED].find((one) =>
    one.test(asked),
  );
  if (!which || !after) return undefined;
  const last = solve(after, corpus);
  if (LOST.test(last.text)) return undefined;
  // "What bookings do I have?" was about each of them.
  const several = last.kind === "list" && last.sources.length > 1;
  if (several && [PLACE, REFERENCE, BRING].includes(which)) {
    if (
      last.sources.length > 6 ||
      ([REFERENCE, BRING].includes(which) && isFound(solve(asked, corpus)))
    )
      return undefined;
    const each = last.sources.flatMap((one) => ofSource(which, one, corpus) ?? []);
    const found = each.filter(({ kind }) => kind !== "not-found");
    return found.length ? joined(...(found as [PodAnswer, ...PodAnswer[]])) : each[0];
  }
  const [source] = last.sources;
  if (!source) return undefined;
  const entry = corpus.entryOf(source);
  if (!entry) return undefined;
  // "My booking reference" by itself may have an answer of its own.
  if ([REFERENCE, BRING, WHO_IS].includes(which) && isFound(solve(asked, corpus))) return undefined;
  const title = quote(titleOf(source), 80);
  const said = saidOf(source);
  const again = (whole: string): PodAnswer | undefined => {
    const answer = solve(whole, corpus);
    return isFound(answer) ||
      (answer.kind === "excerpt" && !answer.unchecked && !!answer.understood)
      ? { ...answer, asked: whole }
      : undefined;
  };
  const [, word = ""] = which.exec(asked) ?? [];
  const { mentions } = read(tidied(after), corpus);
  const line = (pattern: RegExp) => linesOf(entry).find((one) => pattern.test(one));
  switch (which) {
    case PLACE:
    case REFERENCE:
    case BRING:
      return ofSource(which, source, corpus);
    case PAY_BY: {
      if (source.kind === "task" && entry.due)
        return said("fact", `${title} is ${dueOf(entry, corpus)}.`, "The due day of");
      const says = line(/\b(?:pay\w*|due|deposit|balance)\b.*\b(?:by|before|on|due)\b/iu);
      return says
        ? said("excerpt", ended(`${title} says: ${quote(says, 200)}`), "When to pay for")
        : said("not-found", `${title} doesn't say when to pay.`, "When to pay for");
    }
    case HOW_MUCH: {
      const sums = [...new Set(last.text.match(new RegExp(SUM, "gu")) ?? [])];
      const says = line(SUM);
      if (sums.length === 1) return said("fact", last.text, "The amount in");
      return says && ["task", "event", "booking"].includes(source.kind)
        ? said("excerpt", ended(`${title} says: ${quote(says, 200)}`), "The amount in")
        : undefined;
    }
    case WHO_IS: {
      const [person] = mentions;
      const name = person?.people.length === 1 ? person.people[0]?.name.split(" ")[0] : undefined;
      return name ? again(`Who is ${name}'s ${word}?`) : undefined;
    }
    default: {
      const measure = /^Your (\p{L}+(?: \p{L}+)?) was /u.exec(last.text)?.[1];
      return measure
        ? again(`How has my ${measure.toLowerCase()} changed since ${word}?`)
        : undefined;
    }
  }
}
const saidOf =
  (source: PodItem) =>
  (kind: PodAnswer["kind"], text: string, understood: string): PodAnswer => ({
    kind,
    text,
    sources: [source],
    understood: `${understood} ${quote(titleOf(source), 80)}`,
  });
/** The place or the reference of one thing, or what it says to bring. */
function ofSource(which: RegExp, source: PodItem, corpus: Corpus): PodAnswer | undefined {
  const title = quote(titleOf(source), 80);
  const said = saidOf(source);
  const isTimed = ["event", "booking", "trip"].includes(source.kind);
  if (which === PLACE) {
    if (!isTimed) return undefined;
    return source.location
      ? said("fact", `${title} is at ${clean(source.location, 120)}.`, "The place of")
      : said("not-found", `No place is saved with ${title}.`, "The place of");
  }
  if (which === REFERENCE) {
    const code = source.facts?.find(({ kind }) => kind === "reference");
    return (
      code &&
      said("fact", `The reference of ${title} is ${clean(code.value, 60)}.`, "The reference of")
    );
  }
  const entry = corpus.entryOf(source);
  const says =
    entry &&
    linesOf(entry).find((one) =>
      /\b(?:bring|pack|wear|don['’]?t forget|take (?:your|a|an|the|some)|need (?:a|an|your|the|some))\b/iu.test(
        one,
      ),
    );
  if (says)
    return said("excerpt", ended(`${title} says: ${quote(says, 200)}`), "What to bring for");
  return isTimed
    ? said("not-found", `${title} doesn't say what to bring.`, "What to bring for")
    : undefined;
}
const SUM = /[£$€]\s?\d[\d,]*(?:\.\d\d)?/u;

/**
 * "Can I renew them?", after an answer that has no answer to it, is about those and nothing else: a
 * closest text about renewing something would be the wrong thing.
 */
function pointed(
  question: string,
  after: string | undefined,
  answer: PodAnswer,
  corpus: Corpus,
): PodAnswer {
  if (!after || isFound(answer)) return answer;
  const asked = tidied(question);
  const shape = followingShape(asked, read(asked, corpus));
  if (!shape?.points || !/\b(?:it|they|them|that|those|these)\b/iu.test(shape.rest)) return answer;
  // "How much of that was rent?" has its own subject.
  if (/\bof (?:it|that|them)\b/iu.test(shape.rest)) return answer;
  return lost(asked, shape.rest);
}
const lost = (asked: string, rest: string): PodAnswer => ({
  kind: "not-found",
  text: `I can't tell what ${quote(asked)} asks after your last question. Ask it as a whole question.`,
  sources: [],
  unchecked: [rest],
});

const WAY_BACK =
  /^(?:(?:when|what time) (?:is|do i|do we|are we|am i) )?(?:the |my |our )?(?:(?:way|flight|train|ferry|bus|coach|trip|journey|one) )?(?:back|home|coming (?:back|home)|going (?:back|home)|return(?: (?:one|flight|train|ferry|journey|leg|trip))?)$/iu;
/** "And coming back?", after the journey out. */
function wayBack(rest: string, first: PodAnswer, corpus: Corpus): PodAnswer | undefined {
  const [out] = first.sources;
  if (!out || !WAY_BACK.test(rest)) return undefined;
  const [from, to] = [fact(out, "from")?.value, fact(out, "to")?.value];
  if (!from || !to) return undefined;
  const type = clean(fact(out, "type")?.value ?? "journey", 20);
  const home = clean(from, 60);
  for (const question of [
    type === "flight" ? `When do I fly to ${home}?` : `When is my ${type} to ${home}?`,
    `When is my ${type} home?`,
  ]) {
    const answer = solve(question, corpus);
    const [back] = answer.sources;
    if (
      isClear(answer) &&
      back &&
      fact(back, "from")?.value === to &&
      fact(back, "to")?.value === from
    )
      return { ...answer, asked: question };
  }
  return undefined;
}

const tidied = (question: string) =>
  question
    .slice(0, MAX_QUESTION)
    .replace(/\p{Surrogate}/gu, "\ufffd")
    .replace(/\s+/gu, " ")
    .trim();
/** The answer to a question that leans on the one before it, or nothing when it stands alone. */
function following(
  question: string,
  after: string | undefined,
  corpus: Corpus,
): PodAnswer | undefined {
  const [asked, last] = [tidied(question), tidied(after ?? "")];
  if (!last || !corpus.entries.length) return undefined;
  const own = read(asked, corpus);
  const shape = followingShape(asked, own);
  if (!shape || /^(?:thanks?|thank you|cheers|great|hi|hello|hey)\b/iu.test(shape.rest))
    return undefined;
  const home = wayBack(shape.rest, solve(last, corpus), corpus);
  if (home) return home;
  if (shape.swaps) {
    const about = read(shape.rest, corpus);
    const before = read(last, corpus);
    for (const whole of swapped(
      shape,
      about,
      last,
      before,
      corpus.calendar,
      MONEY_WORDS,
      (one) => read(one, corpus).period,
    )) {
      const answer = solve(`${whole}?`, corpus);
      // "Nothing in October" answers "And in October?".
      const isTime = !about.mentions.length && about.terms.every((term) => /^\d{4}$/u.test(term));
      if (isClear(answer) && (isTime || !UNKNOWN.test(answer.text)) && !LOST.test(answer.text))
        return { ...answer, asked: written(`${whole}?`) };
    }
    // "And next month?" says nothing by itself, so nothing is made of it.
    return shape.leans ? lost(asked, shape.rest) : undefined;
  }
  const first = solveOne(last, corpus);
  // "What is her address?" can be asked after "No birthday is saved there."
  const person =
    /\b(?:her|his|him|he|she)\b/iu.test(shape.rest) && read(last, corpus).mentions.length;
  if (!isClear(first) || (first.kind === "not-found" && !person)) return undefined;
  // A share of the last answer, or a count of one row of a table, is not worked out.
  if (/\bof (?:it|that|them)\b/iu.test(shape.rest)) return undefined;
  if (first.sources[0]?.kind === "sheet" && /\bhow (?:much|many)\b/iu.test(shape.rest))
    return undefined;
  const answer = secondHalf(last.replace(/[?.! ]+$/u, ""), shape.rest, first, corpus);
  if (!answer?.asked || LOST.test(answer.text)) return undefined;
  // It is about what the last answer was about, or about that person.
  const same =
    /\b(?:her|his|him|he|she|their|they|them)\b|\bthan\b/iu.test(shape.rest) ||
    answer.kind === "total" ||
    answer.sources.some((source) => first.sources.includes(source));
  return same ? answer : undefined;
}

/**
 * "How much did it cost?", of nothing that is known, is not about all that was ever spent, nor
 * "When is her birthday?" about everybody's.
 */
function unnamed(question: string, corpus: Corpus): PodAnswer | undefined {
  const asked = tidied(question);
  const [, it] =
    /^(?:and )?how (?:much|many|long|far|often)\b.*\b(it|that|they|them|those)\b/iu.exec(asked) ??
    /\b(his|her|he|she|him)\b/iu.exec(asked) ??
    [];
  if (!it) return undefined;
  const isWho = /^h|^she/iu.test(it);
  const { terms, mentions, period } = read(asked, corpus);
  if (mentions.length || period || (!isWho && terms.some((term) => !MONEY_WORDS.has(term))))
    return undefined;
  return {
    kind: "not-found",
    text: `I don't know ${isWho ? "who" : "what"} ${quote(it)} is here. Ask again with ${isWho ? "the" : "its"} name.`,
    sources: [],
    unchecked: [it],
  };
}

const OF_A_CONTACT =
  /\b(?:birthday|number|phone|mobile|address|e-?mail address|postcode|live|lives)\b/iu;
function solve(question: string, corpus: Corpus): PodAnswer {
  const typed = tidied(question);
  const plain = plainly(typed, corpus);
  // "What did mum say?" is about the contact whose note says that she is.
  const named = byName(plain?.question ?? typed, corpus);
  const known = named === undefined ? undefined : settle(named, corpus);
  // Somebody else's note can say "Ella's mum", and that is not whose birthday is meant.
  if (known && isFound(known) && OF_A_CONTACT.test(typed)) return known;
  if (plain) {
    const answer = settle(inTrip(plain.question, corpus), corpus);
    if (isFound(answer) || (isClear(answer) && !UNKNOWN.test(answer.text)))
      return plain.preface ? { ...answer, text: `${answer.text} ${plain.preface}` } : answer;
  }
  const asked = inTrip(typed, corpus);
  const answer = settle(asked, corpus);
  if (isFound(answer)) return answer;
  if (known && isFound(known)) return known;
  // Only a question that got no real answer is asked again in other words.
  const again = rephrased(asked);
  if (!again) return answer;
  const other = settle(again.question, corpus);
  if (!isClear(other) || (other.kind === "not-found" && UNKNOWN.test(other.text))) return answer;
  return again.preface ? { ...other, text: `${again.preface} ${other.text}` } : other;
}
function settle(asked: string, corpus: Corpus): PodAnswer {
  const limit = comparison(asked);
  const against = limit && compared(limit, solveOne(limit.question, corpus));
  if (against) return against;
  const two = versus(asked, corpus.calendar.today);
  const between = two && difference(two, ...two.questions.map((one) => solveOne(one, corpus)));
  if (between) return between;
  const answer = both(asked, corpus) ?? together(asked, corpus) ?? solveOne(asked, corpus);
  return answer.unchecked || answer.kind === "not-found"
    ? (except(asked, corpus) ?? answer)
    : answer;
}

/** "Where did me and Carol stay?" is what "we" did, with somebody that has to be there. */
function together(asked: string, corpus: Corpus): PodAnswer | undefined {
  const going =
    /^(?:am i|are we) (?:travelling|going|flying) (?:to (?<to>.{2,30}) with (?<who>\p{L}+)|with (?<whom>\p{L}+) to (?<place>.{2,30}))\W*$/iu.exec(
      asked,
    )?.groups;
  if (going) {
    const name = going.who ?? going.whom ?? "";
    const answer = solveOne(`Who is coming to ${going.to ?? going.place}?`, corpus);
    if (!isFound(answer)) return undefined;
    const coming = answer.sources.some(({ people }) =>
      people?.some((one) => stems(one).includes(stem(fold(name)))),
    );
    return {
      ...answer,
      text: coming
        ? `Yes. ${answer.text}`
        : `${answer.text} It doesn't name ${clean(corpus.person(name)?.name.split(" ")[0] ?? name, 40)}.`,
    };
  }
  const [pair, after, before] =
    /\b(?:(?:me|i) and (\p{L}+)|(\p{L}+) and (?:me|i))\b/iu.exec(asked) ?? [];
  const name = after ?? before;
  if (!pair || !name) return undefined;
  const answer = solveOne(asked.replace(pair, "we"), corpus);
  if (!isClear(answer) || !["fact", "list", "total"].includes(answer.kind)) return undefined;
  const there = [answer.text, ...answer.sources.flatMap(({ people }) => people ?? [])].some(
    (text) => corpus.stemsOf(text).includes(stem(fold(name))),
  );
  return there
    ? answer
    : {
        ...answer,
        text: `${answer.text} It doesn't say whether ${clean(corpus.person(name)?.name.split(" ")[0] ?? name, 40)} was there.`,
      };
}

/** "Which tasks are due this week except the ones for the launch?" */
function except(asked: string, corpus: Corpus): PodAnswer | undefined {
  const parts = without(asked);
  if (!parts) return undefined;
  const terms = read(parts.rest, corpus).subject;
  if (!terms.length) return undefined;
  const unwanted = new Set(having(corpus, terms).map(({ entry }) => entry.item));
  if (!unwanted.size) return undefined;
  const others = corpus.entries.flatMap(({ item }) => (unwanted.has(item) ? [] : [item]));
  if (!others.length) return undefined;
  const answer = solveOne(parts.question, new Corpus(others, corpus.calendar, corpus.owner));
  if (answer.unchecked || !answer.understood) return undefined;
  const left = quote(parts.rest, 60);
  return {
    ...answer,
    text: `${answer.text} That leaves out anything that mentions ${left}.`,
    understood: `${answer.understood}, leaving out ${left}`,
  };
}

/** The words that a question begins with, so that the half of a sentence is one by itself. */
const ASKS =
  "(?:what|when|where|who|whose|which|how|did|do|does|have|has|is|are|am|was|were|can|will)";
const HALVES = [
  // "Did Maya email me or did I email Maya?"
  /^((?:did|do|does|have|has|is|are|was|were) .+?),? or ((?:did|do|does|have|has|is|are|was|were) .+)$/iu,
  new RegExp(
    `^(${ASKS}(?:['’]s)? .+?),? (?:and|&) (?:also )?((?:by when|at what time|${ASKS}(?:['’]s)?)\\b.*)$`,
    "iu",
  ),
] as const;

const isClear = ({ kind, unchecked, understood }: PodAnswer) =>
  kind !== "excerpt" && !unchecked && !!understood;
const isFound = (answer: PodAnswer) => isClear(answer) && answer.kind !== "not-found";
/** "When do I fly to Lisbon and where am I staying?" is two questions, when each has an answer. */
function both(asked: string, corpus: Corpus): PodAnswer | undefined {
  const shared = sharing(asked);
  if (shared) {
    // "On broadband and on my mobile last month" is about that month for both.
    const readings = shared.map((half) => read(half, corpus));
    const when = readings
      .flatMap(({ full, taken }) => taken.map(([start, end]) => full.slice(start, end)))
      .join(" ");
    const answers = shared.map((half, at) =>
      solveOne(readings[at]?.period ? half : `${half} ${when}`, corpus),
    );
    const [first, second] = answers as [PodAnswer, PodAnswer];
    if (
      answers.every((answer) => isClear(answer) && answer.kind !== "not-found") &&
      first.text !== second.text
    )
      return joined(first, second);
  }
  for (const halves of HALVES) {
    const [, one, two] = halves.exec(asked) ?? [];
    if (!one || !two) continue;
    const first = solveOne(one, corpus);
    if (!isClear(first)) continue;
    const found = secondHalf(one, two.replace(/[?.! ]+$/u, ""), first, corpus);
    const second = found && LOST.test(found.text) ? undefined : found;
    if (first.text === second?.text) continue;
    if (!second) {
      if (
        first.kind === "not-found" ||
        halves === HALVES[0] ||
        !isPartOf(solveOne(asked, corpus), first)
      )
        continue;
      // The half that has no answer is named, or the other would seem to be all there is.
      return {
        ...first,
        text: `${first.text} I couldn't find an answer to ${quote(two.replace(/[?.! ]+$/u, ""), 80)}.`,
      };
    }
    // "What is on tomorrow and what is due?": the first answer can have all of the second in it.
    const known =
      second.kind === "list" &&
      first.kind === "list" &&
      second.sources.every(({ title }) => first.text.includes(clean(title, 80)));
    if (
      known ||
      (/^where\b/iu.test(two) &&
        first.text.includes(clean(second.sources[0]?.location ?? "\n", 80)))
    )
      return first;
    return joined(first, second);
  }
  return undefined;
}
/** Nothing has that name. "No open tasks" was looked up, and stands. */
const UNKNOWN =
  /^(?:I found no payment that mentions|Your pod has no (?:meal plan|list of|shopping list)|Your meal plan has nothing|I didn't understand|Nothing in your pod mentions|Your pod shows no money)/u;
/** What is said of a question that was not understood, and not of one that has no results. */
const LOST = /^(?:I didn't understand|I couldn't find an answer|Nothing in your pod mentions)/u;
/** Whether the next question can lean on this one: something was understood and looked up. */
export const canFollow = (answer: PodAnswer): boolean =>
  isClear(answer) && !UNKNOWN.test(answer.text) && !LOST.test(answer.text);
/** Whether the whole question got no more than the answer to its first half. */
const isPartOf = (whole: PodAnswer, first: PodAnswer) =>
  !isClear(whole) || whole.kind === "not-found" || whole.text.startsWith(first.text);
function joined(...answers: readonly PodAnswer[]): PodAnswer {
  const [first] = answers;
  return {
    kind: answers.every(({ kind }) => kind === "not-found") ? "not-found" : "list",
    // The second answer can end with the event or booking that the first one gave.
    text: answers
      .map(({ text }, at) => (at ? text.replace(first?.text ?? "", "").trim() : text))
      .join(" "),
    sources: [...new Set(answers.flatMap(({ sources }) => sources))],
    understood: answers.map(({ understood }) => understood).join("; "),
  };
}
const DETAIL =
  "(?:phone number|email address|email|address|birthday|(?:booking )?reference(?: number)?|flight number|train number|seat(?: number)?|check-?in time)";
/** Two things asked of one: "Dana's phone number and email", "on broadband and on my mobile". */
function sharing(asked: string): [string, string] | undefined {
  const [, before, one, middle, two, after] =
    new RegExp(
      `^(.*?\\b)(${DETAIL})\\b(.*?) (?:and|&) (?:(?:my|the|her|his|their|our) )?(${DETAIL})\\b(.*)$`,
      "iu",
    ).exec(asked) ?? [];
  if (one && two) return [`${before}${one}${middle}${after}`, `${before}${two}${middle}${after}`];
  const [, start, first, second] =
    /^(how much (?!more|less).+? (?:on|for|at) )(.+?) and (?:on|for|at) (.+)$/iu.exec(asked) ?? [];
  return start && first && second ? [`${start}${first}`, `${start}${second}`] : undefined;
}
/** The second half as it stands, or with what it takes from the first: "it", the place or the day. */
function secondHalf(
  one: string,
  two: string,
  first: PodAnswer,
  corpus: Corpus,
): PodAnswer | undefined {
  const [own, before] = [read(two, corpus), read(one, corpus)];
  const [source] = first.sources;
  const it = /\b(?:it|that|they|them|there|this)\b/iu;
  const title = source && `"${clean(source.title, 80).replace(/"/gu, "")}"`;
  const then = before.taken.map(([start, end]) => before.full.slice(start, end).trim()).join(" ");
  const day = own.period ? "" : then;
  const things = before.said
    .filter(({ term }) => before.subject.includes(term) && !own.subject.includes(term))
    .map(({ word }) => word)
    .join(" ");
  /** Without the "expire" of "When does my passport expire?". */
  const named = before.said
    .filter(({ term }) => before.subject.includes(term) && !own.subject.includes(term))
    .filter(({ term }) => !DOES.has(term))
    .map(({ word }) => word)
    .join(" ");
  const bought = before.said
    .filter(({ term }) => before.subject.includes(term) && !MONEY_WORDS.has(term))
    .map(({ word }) => word)
    .join(" ");
  const person =
    before.mentions[0]?.people[0]?.name ?? (source?.kind === "contact" ? source.title : undefined);
  const spent = /^how much (?:did|do|have) (?:i|we) \w+/iu.exec(one)?.[0];
  const asksIt = /\b(?:it|that|they|them)\b/iu;
  // "And how much was it last month?" is the first half again, at another time.
  const again =
    own.period && !own.terms.length && /^(?:how much|what) (?:was|is|were|are)\b/iu.test(two)
      ? `${before.taken.reduceRight((text, [start, end]) => text.slice(0, start) + text.slice(end), before.full)} ${own.taken.map(([start, end]) => own.full.slice(start, end)).join(" ")}`
      : undefined;
  // "When was I last at the market and what did I spend?" is about that market on that day.
  const pays =
    /\b(?:spen[dt]|pay|paid|cost)\b/iu.test(two) && !own.mentions.length && things
      ? own.terms.every((term) => MONEY_WORDS.has(term))
      : false;
  if (pays && !own.period) {
    const on = /^when\b/iu.test(one) ? (source?.date ?? source?.start)?.slice(0, 10) : undefined;
    const answer = solveOne(`${two} at ${things} ${on ? `on ${on}` : day}?`, corpus);
    return isClear(answer) && answer.kind !== "not-found" ? answer : undefined;
  }
  // "And how many hours are they doing?", after some rows of a sheet, is about those rows.
  if (source?.kind === "sheet" && first.kind === "list" && /\b(?:they|them|their)\b/iu.test(two))
    return undefined;
  const than = /^(?:is|was) (?:that|it|this) (more|less|higher|lower) than (.+)$/iu.exec(two);
  const alone = !own.mentions.length && !own.terms.length && !own.period && !it.test(two);
  const tries = [
    // "How much on groceries last month and how much on eating out?"
    ...(spent && /^how much (?:on|for|in|at)\b/iu.test(two)
      ? [`${two.replace(/^how much/iu, spent)} ${day}`]
      : []),
    ...(person && /\b(?:her|his|him|he|she|their|them|they)\b/iu.test(two)
      ? [
          two
            .replace(
              /\b(?:his|their|her(?= (?:email|phone|number|address|birthday|job)\b))\b/iu,
              `${person}'s`,
            )
            .replace(/\b(?:her|him|he|she|them|they)\b/iu, person),
        ]
      : []),
    ...(again ? [again] : []),
    // "Is that more than last month?", after the last payment of a bill.
    ...(than &&
    !spent &&
    bought &&
    source?.kind === "transaction" &&
    /\blast (?:month|week|year)\b/iu.test(than[2] ?? "")
      ? [
          `did I spend ${/^(?:less|lower)$/iu.test(than[1] ?? "") ? "less" : "more"} on ${bought} this ${/(month|week|year)/iu.exec(than[2] ?? "")?.[1]} than ${than[2]}`,
        ]
      : []),
    // "And is that more than usual?"
    ...(than && spent && bought
      ? [
          `did I spend ${than[1]} on ${bought} ${(before.period?.to ?? "") >= corpus.calendar.today ? "" : then} than ${than[2]}`,
        ]
      : []),
    ...(it.test(two) && title ? [two.replace(it, title)] : []),
    ...(asksIt.test(two) && things ? [two.replace(asksIt, `the ${named || things}`)] : []),
    ...(/^(?:when|where)$/iu.test(two) && title ? [`${two} is ${title}`] : []),
    ...(alone && title && /^who(?:'s|\b)/iu.test(two) ? [`${two} to ${title}`] : []),
    ...(alone && things ? [`${two} in ${things}`, `${two} for ${things}`] : []),
    ...(/^by when$/iu.test(two) && title ? [`when is ${title} due`] : []),
    ...(day ? [`${two} ${day}`] : []),
    // "What did Bram say about it?" is not answered by all that Bram ever said.
    ...(asksIt.test(two) || /\b(?:her|his|him|he|she)\b/iu.test(two) ? [] : [two]),
  ];
  for (const question of than
    ? tries.slice(0, bought && (spent || source?.kind === "transaction") ? 1 : 0)
    : tries) {
    const answer = solve(`${question.replace(/\s+/gu, " ")}?`, corpus);
    if (isClear(answer) && answer.kind !== "not-found")
      return { ...answer, asked: written(`${question}?`) };
  }
  // "When is her birthday?" has an answer when none is saved, and it is about that person.
  if (person && /\b(?:her|his|him|he|she)\b/iu.test(two)) {
    const answer = solveOne(`${tries[0]}?`, corpus);
    return isClear(answer) ? { ...answer, asked: written(`${tries[0]}?`) } : undefined;
  }
  if (asksIt.test(two)) return undefined;
  const answer = solveOne(`${two}?`, corpus);
  return isClear(answer) ? answer : undefined;
}

function solveOne(asked: string, corpus: Corpus): PodAnswer {
  if (
    !/[\p{L}\p{N}]/u.test(asked) ||
    /^(?:ok|okay|and|great|thanks?|thank you|cheers)\W*$/iu.test(asked)
  )
    return { kind: "not-found", text: "Ask a question about something in your pod.", sources: [] };
  if (!corpus.entries.length)
    return { kind: "not-found", text: "Your pod has nothing to answer from yet.", sources: [] };
  const reading = read(asked, corpus);
  if (reading.impossible)
    return {
      kind: "not-found",
      text: `There is no such date as ${quote(reading.impossible, 40)}.`,
      sources: [],
      unchecked: [reading.impossible],
    };
  const stranger = reading.mentions.find((mention) => mention.stranger);
  if (stranger) {
    const names = join(stranger.people.slice(0, 3).map(({ name }) => clean(name, 60)));
    return {
      kind: "not-found",
      text: `Nothing in your pod mentions ${quote(stranger.stranger ?? "", 60)}. The closest ${stranger.people.length === 1 ? "name is" : "names are"} ${names}.`,
      sources: [],
      understood: `Something about ${quote(stranger.stranger ?? "", 60)}`,
    };
  }
  const context: Question = { corpus, reading };
  const anchored = anchor(context);
  let closest: PodAnswer | undefined;
  const attempts: [attempt: Question, answerer: Answerer][] = [
    [context, order],
    ...(anchored ? ANSWERERS.map((one): [Question, Answerer] => [anchored.context, one]) : []),
    ...ANSWERERS.map((one): [Question, Answerer] => [context, one]),
  ];
  for (const [attempt, answerer] of attempts) {
    const using = anchored && attempt === anchored.context ? anchored : undefined;
    const claims = new Claims(attempt.reading, using?.applied);
    const found = answerer({ ...attempt, claims });
    if (!found) continue;
    const left = claims.left(found, corpus);
    if (left.length) {
      // Another reading may take every word into account. If none does, the first one stands.
      closest ??= caveated(found, left);
      continue;
    }
    // "I found no payment for photography" does not stand when a spreadsheet has it.
    if (found.kind === "not-found" && answerer !== cells) {
      const inSheet = new Claims(reading);
      const cell = cells({ ...context, claims: inSheet });
      // "No finished tasks" was looked up, and stands unless the sheet is a list of chores itself.
      const isAbout =
        UNKNOWN.test(found.text) ||
        cell?.sources[0]?.tables?.some(({ columns }) =>
          stems(columns.join(" ")).some((term) => reading.kindStems.has(term)),
        );
      if (cell && isAbout && !inSheet.left(cell, corpus).length) return whole(cell, context);
    }
    if (closest && !["fact", "list", "total"].includes(found.kind)) continue;
    const answer = whole(found, attempt);
    const corrected = reading.corrected
      .map(([from, to]) => ` (reading ${quote(from, 40)} as ${quote(to, 40)})`)
      .join("");
    return measured(
      {
        ...answer,
        ...(answer.understood ? { understood: `${answer.understood}${corrected}` } : {}),
        ...(using ? { sources: [...new Set([...answer.sources, using.item])] } : {}),
      },
      measureOf(found),
    );
  }
  return closest ?? inOtherWords(reading, corpus) ?? notFound(reading, corpus);
}

/** What was found, without a yes or no, and after it says which words were left out. */
function caveated(answer: PodAnswer, left: readonly string[]): PodAnswer {
  const words = join(left.slice(0, 3).map((word) => quote(word, 60)));
  const text = answer.text
    .replace(/^(?:Yes|No)[.,] /u, "")
    .replace(/^Not completely free: you/u, "You")
    .replace(/^Not yet\. /u, "");
  const { sources } = answer;
  return {
    ...answer,
    kind: sources.length ? "excerpt" : "not-found",
    text: sources.length
      ? `I couldn't take ${words} into account, so this is only the closest I found. ${capital(text)}`
      : `I couldn't take ${words} into account. Without that: ${text}`,
    unchecked: left,
  };
}

/** Turns "before the launch" into a period, for questions about what falls in it. */
function anchor(context: Question):
  | {
      context: Question;
      item: PodItem;
      applied: readonly (readonly [start: number, end: number])[];
    }
  | undefined {
  const { reading } = context;
  if (
    /\bwhen\b|\bwhere\b|\bhow (?:long|many (?:days|weeks|months|nights|sleeps|hours))\b/u.test(
      reading.full,
    )
  )
    return undefined;
  const period = around(context);
  if (!period) return undefined;
  const { entry, word, ...span } = period;
  // "What does Bram need before the launch?" is still about Bram, who is at the launch too.
  const phrase = reading.tokens.slice(reading.tokens.findIndex((token) => token.word === word));
  const dropped = (term: string) =>
    (entry.title.has(term) || entry.side.has(term) || entry.body.has(term)) &&
    phrase.some((token) => reading.termOf(token) === term);
  // "What is on during the trip?" asks for anything, not for trips.
  const place = (wanted: (term: string, word: string) => boolean) =>
    reading.tokens.findIndex((token) => wanted(reading.termOf(token), token.word));
  const inside = place((term) => reading.kindStems.has(term)) > place((_, said) => said === word);
  const terms = reading.terms.filter((term) => !dropped(term));
  const applied = reading.tokens
    .filter(
      (token) =>
        token.word === word ||
        dropped(reading.termOf(token)) ||
        (inside && reading.kindStems.has(reading.termOf(token))),
    )
    .map(({ start, end }) => [start, end] as const)
    .concat(reading.taken);
  const { kind, ...others } = reading;
  return {
    item: entry.item,
    applied,
    context: {
      ...context,
      reading: {
        ...others,
        ...(kind && !inside ? { kind } : {}),
        period: span,
        terms,
        subject: reading.subject.filter((term) => !dropped(term)),
        mentions: reading.mentions.filter(({ stems }) => !stems.every(dropped)),
      },
    },
  };
}

function notFound(reading: Reading, corpus: Corpus): PodAnswer {
  // "What time does the library close?" asks nothing about the word "time".
  const missing = reading.said.find(
    ({ term, word }) =>
      !corpus.knows(term) &&
      !reading.kindStems.has(term) &&
      !/^(?:time|day|date)s?$/u.test(word.toLowerCase()),
  );
  const first = missing?.word;
  const topic = about(reading);
  const understood = topic ? `Anything${topic}` : undefined;
  return {
    kind: "not-found",
    text: first
      ? isThing(reading, missing.term, first)
        ? `Nothing in your pod mentions ${quote(first, 60)}.`
        : `I didn't understand ${quote(first, 60)}, so I can't answer that.`
      : "I couldn't find an answer to that in your pod.",
    sources: [],
    ...(understood ? { understood } : {}),
  };
}

/** A name or a thing that somebody could have saved, and not an everyday word of the question. */
function isThing({ tokens, termOf }: Reading, term: string, typed: string): boolean {
  const at = tokens.findIndex((token) => termOf(token) === term);
  const before = tokens[at - 1]?.word;
  return (
    // "dentist" alone, or a few words without a question around them.
    tokens.every(({ word }) => !isStop(word)) ||
    /^\p{Lu}|\d/u.test(at > 0 ? typed : "") ||
    (!!before && introduces(before)) ||
    // "Get to paris" names a place, and "want to skip" does not.
    (before === "to" &&
      /^(?:go|going|get|went|been|trip|travel|flight|fly|train|way|sent|send|wrote)$/u.test(
        tokens[at - 2]?.word ?? "",
      ))
  );
}

/** "my passport" for “Alice's passport”, or the title in quotation marks. */
function named(item: PodItem, corpus: Corpus): string {
  const title = clean(item.title, 60);
  const own = /^(\p{L}+)['’]s /u.exec(title);
  const mine = own?.[1] !== undefined && own[1] === corpus.owner?.split(" ")[0];
  return mine ? `my ${title.slice(own[0].length)}` : quote(title);
}
const saved = (name: string, corpus: Corpus) =>
  corpus.entries.some(({ item }) => item.kind === "contact" && item.title === name);
const givenName = (name: string) => clean(name.split(" ")[0] ?? name, 40);

/** Questions of a fixed form about an item. They are offered only after they have been tried. */
function questionsOn(entry: Entry, corpus: Corpus): string[] {
  const { item } = entry;
  const title = named(item, corpus);
  const to = fact(item, "to")?.value;
  const span = occurrence(entry, corpus, false);
  const over = !!span && isOver(span, corpus);
  const { today } = corpus.calendar;
  const countdown = (name: string) =>
    !item.occurrences && span && daysBetween(today, span.start.day) > 1
      ? [`How long until ${name}?`]
      : [];
  switch (item.kind) {
    case "booking":
    case "trip": {
      const place = clean(to ?? item.location ?? item.title, 40)
        .split(",")
        .at(-1)
        ?.trim();
      if (!place) return [];
      if (over)
        return [
          `How much did I spend on ${place}?`,
          `Where did we stay in ${place}?`,
          `Tell me about ${place}`,
        ];
      return [
        `Where am I staying in ${place}?`,
        `Who is coming to ${place}?`,
        `What is my booking reference for ${place}?`,
        ...countdown(place),
        `Which tasks are about ${place}?`,
      ];
    }
    case "event":
      return [
        ...(item.location && !item.occurrences
          ? [`${over ? "Where was" : "Where is"} ${title}?`]
          : []),
        ...countdown(title),
        `Which tasks are about ${title}?`,
      ];
    case "task":
      return [
        "Which tasks are overdue?",
        "What do I need to do this week?",
        ...(item.group && !/^inbox$/iu.test(item.group)
          ? [`What is left to do for ${clean(item.group, 40)}?`]
          : []),
      ];
    case "contact": {
      const name = givenName(item.title);
      return [
        `What did ${name} say last?`,
        `When do I see ${name} next?`,
        `What is ${name}'s email address?`,
        `What is ${name}'s phone number?`,
      ];
    }
    case "transaction":
      return [
        ...(item.group && (item.amount?.value ?? 0) < 0
          ? [`How much did I spend on ${clean(item.group, 40).toLowerCase()} last month?`]
          : []),
        "What did I spend the most on this month?",
        "What was my biggest payment last month?",
      ];
    case "chat":
    case "email":
      return item.from && !corpus.isOwner(item.from) && saved(item.from, corpus)
        ? [
            `When do I see ${givenName(item.from)} next?`,
            `What is ${givenName(item.from)}'s email address?`,
            "Which emails are unread?",
          ]
        : ["Which emails are unread?"];
    default:
      return fact(item, "expires")
        ? [`When does ${title} expire?`, "What expires in the next two months?"]
        : [];
  }
}

const same = (a: string, b: string) =>
  words(a.toLowerCase()).join(" ") === words(b.toLowerCase()).join(" ");
function follow(answer: PodAnswer, question: string, corpus: Corpus, limit = 3): string[] {
  const found: string[] = [];
  const texts = new Set([answer.text]);
  const sources = new Set(answer.sources.slice(0, 3));
  const options = corpus.entries
    .filter(({ item }) => sources.has(item))
    .sort((a, b) => answer.sources.indexOf(a.item) - answer.sources.indexOf(b.item))
    .flatMap((entry) => questionsOn(entry, corpus));
  for (const option of [...options, "What is on today?", "What is next in my calendar?"]) {
    if (found.length === limit) break;
    if (same(option, question) || found.some((other) => same(other, option))) continue;
    const reply = solve(option, corpus);
    // Never offer a question that this pod cannot answer, or one with the same answer again.
    if (reply.kind === "not-found" || reply.kind === "excerpt" || texts.has(reply.text)) continue;
    texts.add(reply.text);
    found.push(option);
  }
  return found;
}

/**
 * The items that have most to do with a question, for a caller that gives them to an
 * `AnswerModel`: what the answer was made from, then the closest other texts.
 */
export function relevantItems(
  question: string,
  items: readonly PodItem[],
  options: AnswerOptions,
  limit = 8,
): PodItem[] {
  const corpus = corpusOf(items, options);
  const { subject } = read(question.slice(0, MAX_QUESTION), corpus);
  const close = corpus.entries
    .map((entry) => ({ entry, score: corpus.bm25(entry, subject) }))
    .filter(({ entry, score }) => score > 0 && corpus.relevance(entry, subject).coverage >= 0.4)
    .sort((a, b) => b.score - a.score)
    .map(({ entry }) => entry.item);
  return [...new Set([...solve(question, corpus).sources, ...close])].slice(0, limit);
}

const offers = ({ kind, unchecked }: PodAnswer) => kind !== "not-found" && !unchecked;

/** Example questions that this pod can answer, each about a different kind of thing in it. */
export function suggestQuestions(
  items: readonly PodItem[],
  options: AnswerOptions,
  limit = 6,
): string[] {
  const corpus = corpusOf(items, options);
  const { now, today } = corpus.calendar;
  const ahead = corpus.entries
    .filter(({ spans }) => spans.some(({ start }) => start.at > now.at))
    .sort(
      (a, b) =>
        (a.spans.find(({ start }) => start.at > now.at)?.start.at ?? 0) -
        (b.spans.find(({ start }) => start.at > now.at)?.start.at ?? 0),
    );
  const first = (kind: PodItem["kind"], test: (item: PodItem) => boolean = () => true) =>
    (
      ahead.find(({ item }) => item.kind === kind && test(item)) ??
      corpus.entries.find(({ item }) => item.kind === kind && test(item))
    )?.item;
  const journey = ahead.find(({ item }) => item.kind === "booking" && fact(item, "to"))?.item;
  const messages = corpus.entries
    .filter(
      ({ item }) =>
        (item.kind === "chat" || item.kind === "email") && item.from && !corpus.isOwner(item.from),
    )
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const correspondent = messages.find(({ item }) =>
    corpus.entries.some(
      (entry) =>
        entry.item.kind === "contact" &&
        entry.item.title === item.from &&
        fact(entry.item, "email"),
    ),
  )?.item.from;
  const groups = new Map<string, number>();
  for (const { item, date } of corpus.entries)
    if (
      item.kind === "transaction" &&
      item.group &&
      !/^transfers?$/iu.test(item.group) &&
      (item.amount?.value ?? 0) < 0 &&
      date?.day.slice(0, 7) === today.slice(0, 7)
    )
      groups.set(item.group, (groups.get(item.group) ?? 0) + 1);
  const category = [...groups].sort((a, b) => b[1] - a[1])[0]?.[0];
  const expiry = ({ item }: Entry) => corpus.calendar.read(fact(item, "expires")?.value)?.day ?? "";
  const expiring = corpus.entries
    .filter((entry) => expiry(entry) >= today)
    .sort(
      (a, b) =>
        Number(b.title.has("passport")) - Number(a.title.has("passport")) ||
        expiry(a).localeCompare(expiry(b)),
    )[0]?.item;
  const event = first("event", (item) => !item.occurrences && !!item.location);
  const candidates = [
    ...(journey
      ? [
          `When do I ${/flight/iu.test(fact(journey, "type")?.value ?? "") ? "fly" : "travel"} to ${clean(fact(journey, "to")?.value ?? "", 40)}?`,
        ]
      : []),
    "Which tasks are overdue?",
    "What is on tomorrow?",
    ...(category
      ? [`How much did I spend on ${clean(category, 40).toLowerCase()} this month?`]
      : []),
    ...(correspondent ? [`What did ${givenName(correspondent)} say last?`] : []),
    ...(expiring ? [`When does ${named(expiring, corpus)} expire?`] : []),
    ...(event ? [`Where is ${named(event, corpus)}?`] : []),
    ...(correspondent ? [`What is ${givenName(correspondent)}'s email address?`] : []),
    "What do I need to do this week?",
    "What is next in my calendar?",
    ...(first("note") ? [`What is in ${quote(first("note")?.title ?? "", 50)}?`] : []),
    ...(first("document") ? [`What is in ${quote(first("document")?.title ?? "", 50)}?`] : []),
  ];
  const found: string[] = [];
  for (const question of candidates) {
    if (found.length === limit) break;
    if (!found.includes(question) && offers(solve(question, corpus))) found.push(question);
  }
  return found;
}
