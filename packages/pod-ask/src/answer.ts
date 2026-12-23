// AUTHORED-BY Claude Opus 5.6
/**
 * Answers a question from the items of a pod, with rules and word counts only: no model, no
 * network, no clock but the one it is given. Whatever a sentence states comes from its sources.
 */

import type { Answerer, Context } from "./answers/common.js";
import { attribute, missingAttribute, who } from "./answers/facts.js";
import { done, list, tasks, topic } from "./answers/lists.js";
import { messages } from "./answers/messages.js";
import { spending } from "./answers/money.js";
import { excerpt } from "./answers/text.js";
import { agenda, around, howLong, next, when, where } from "./answers/times.js";
import { Calendar } from "./calendar.js";
import { Corpus, fact } from "./corpus.js";
import type { AnswerOptions, PodAnswer, PodItem } from "./items.js";
import { clean, quote, titleOf } from "./phrases.js";
import { type Reading, read } from "./reading.js";
import { words } from "./words.js";

const MAX_QUESTION = 2000;

/** Most specific first. Each one leaves a question that it does not understand to the next. */
const ANSWERERS: readonly Answerer[] = [
  attribute,
  spending,
  howLong,
  who,
  messages,
  next,
  tasks,
  done,
  agenda,
  when,
  where,
  missingAttribute,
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
  const key = `${options.now.getTime()}|${options.timeZone ?? ""}|${options.owner ?? ""}|${items.length}`;
  const known = indexed.get(items);
  if (known?.key === key) return known.corpus;
  const corpus = new Corpus(items, new Calendar(options.now, options.timeZone), options.owner);
  indexed.set(items, { key, corpus });
  return corpus;
}

export function answerQuestion(
  question: string,
  items: readonly PodItem[],
  options: AnswerOptions,
): PodAnswer {
  const corpus = corpusOf(items, options);
  const answer = solve(question, corpus);
  const followUps = follow(answer, question, corpus);
  return followUps.length ? { ...answer, followUps } : answer;
}

function solve(question: string, corpus: Corpus): PodAnswer {
  const asked = question
    .slice(0, MAX_QUESTION)
    .replace(/\p{Surrogate}/gu, "\ufffd")
    .replace(/\s+/gu, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(asked))
    return { kind: "not-found", text: "Ask a question about something in your pod.", sources: [] };
  if (!corpus.entries.length)
    return { kind: "not-found", text: "Your pod has nothing to answer from yet.", sources: [] };
  const reading = read(asked, corpus);
  const context: Context = { corpus, reading };
  const anchored = anchor(context);
  for (const attempt of anchored ? [anchored.context, context] : [context])
    for (const answerer of ANSWERERS) {
      const answer = answerer(attempt);
      if (!answer) continue;
      const corrected = reading.corrected
        .map(([from, to]) => ` (reading ${quote(from, 40)} as ${quote(to, 40)})`)
        .join("");
      return {
        ...answer,
        ...(answer.understood ? { understood: `${answer.understood}${corrected}` } : {}),
        ...(anchored && attempt === anchored.context
          ? { sources: [...new Set([...answer.sources, anchored.item])] }
          : {}),
      };
    }
  return notFound(reading, corpus);
}

/** Turns "before the launch" into a period, for questions about what falls in it. */
function anchor(context: Context): { context: Context; item: PodItem } | undefined {
  const { reading } = context;
  if (/\bwhen\b|\bwhere\b|\bhow (?:long|many days)\b/u.test(reading.full)) return undefined;
  const period = around(context);
  if (!period) return undefined;
  const { entry, ...span } = period;
  const dropped = (term: string) =>
    entry.title.has(term) || entry.side.has(term) || entry.body.has(term);
  const terms = reading.terms.filter((term) => !dropped(term));
  return {
    item: entry.item,
    context: {
      ...context,
      reading: {
        ...reading,
        period: span,
        terms,
        subject: reading.subject.filter((term) => !dropped(term)),
        mentions: reading.mentions.filter(({ stems }) => !stems.every(dropped)),
        topic: reading.topic
          .split(" ")
          .filter((word) => words(word).length && !entry.title.has(word))
          .join(" "),
      },
    },
  };
}

function notFound(reading: Reading, corpus: Corpus): PodAnswer {
  const unknown = reading.topic
    .split(" ")
    .filter(Boolean)
    .filter((_, index) => {
      const term = reading.terms[index];
      return term !== undefined && !corpus.knows(term);
    });
  const [first] = unknown;
  const understood = reading.topic ? `Anything about ${quote(reading.topic, 120)}` : undefined;
  return {
    kind: "not-found",
    text: first
      ? `Nothing in your pod mentions ${quote(first, 60)}.`
      : "Nothing in your pod answers that.",
    sources: [],
    ...(understood ? { understood } : {}),
  };
}

/** Questions of a fixed form about an item. They are offered only after they have been tried. */
function about(item: PodItem): string[] {
  const title = clean(item.title, 60);
  const to = fact(item, "to")?.value;
  switch (item.kind) {
    case "booking":
    case "trip": {
      const place =
        clean(to ?? item.location ?? title, 40)
          .split(",")
          .at(-1)
          ?.trim() ?? title;
      return [
        ...(to ? [`What is my booking reference for ${place}?`] : []),
        `Who is coming to ${place}?`,
        `Where am I staying in ${place}?`,
        `How long until ${place}?`,
        `Which tasks are about ${place}?`,
        `How much did I spend on ${place}?`,
      ];
    }
    case "event":
      return [
        ...(item.location ? [`Where is ${title}?`] : [`When is ${title}?`]),
        `Which tasks are about ${title}?`,
        `How long until ${title}?`,
      ];
    case "task":
      return [
        "Which tasks are overdue?",
        ...(item.group ? [`What is left to do for ${clean(item.group, 40)}?`] : []),
        "What do I need to do this week?",
      ];
    case "contact":
      return [
        `What did ${clean(title.split(" ")[0] ?? title, 40)} say last?`,
        `What is ${title}'s email address?`,
        `When do I see ${clean(title.split(" ")[0] ?? title, 40)} next?`,
      ];
    case "transaction":
      return [
        ...(item.group
          ? [`How much did I spend on ${clean(item.group, 40).toLowerCase()} last month?`]
          : []),
        "What did I spend the most on this month?",
        "What was my biggest payment last month?",
      ];
    case "chat":
    case "email":
      return item.from
        ? [
            `What is ${clean(item.from, 40)}'s email address?`,
            `What is the latest email from ${clean(item.from, 40)}?`,
            "Which emails are unread?",
          ]
        : ["Which emails are unread?"];
    default:
      return fact(item, "expires")
        ? [`When does ${title} expire?`, "What expires in the next two months?"]
        : [`Tell me about ${title}`];
  }
}

const same = (a: string, b: string) =>
  words(a.toLowerCase()).join(" ") === words(b.toLowerCase()).join(" ");
function follow(answer: PodAnswer, question: string, corpus: Corpus, limit = 3): string[] {
  const found: string[] = [];
  const texts = new Set([answer.text]);
  const options = answer.sources.slice(0, 3).flatMap(about);
  for (const option of [...options, "What is on today?", "What is next in my calendar?"]) {
    if (found.length === limit) break;
    if (same(option, question) || found.some((other) => same(other, option))) continue;
    if (answer.kind === "not-found" && option === options[0]) continue;
    const reply = solve(option, corpus);
    // Never offer a question that this pod cannot answer, or one with the same answer again.
    if (reply.kind === "not-found" || reply.kind === "excerpt" || texts.has(reply.text)) continue;
    texts.add(reply.text);
    found.push(option);
  }
  return found;
}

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
  const expiring = corpus.entries.find(({ item }) => fact(item, "expires"))?.item;
  const event = first("event", (item) => !item.occurrences);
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
    ...(correspondent
      ? [`What did ${clean(correspondent.split(" ")[0] ?? "", 40)} say last?`]
      : []),
    ...(expiring
      ? [`When does ${clean(expiring.title, 50).replace(/^\p{L}+['’]s /u, "my ")} expire?`]
      : []),
    ...(event ? [`Where is ${clean(titleOf(event), 60)}?`] : []),
    ...(correspondent ? [`What is ${clean(correspondent, 40)}'s email address?`] : []),
    "What do I need to do this week?",
    "What is next in my calendar?",
    ...(first("note") ? [`Tell me about ${clean(first("note")?.title ?? "", 50)}`] : []),
    ...(first("document") ? [`Tell me about ${clean(first("document")?.title ?? "", 50)}`] : []),
  ];
  const found: string[] = [];
  for (const question of candidates) {
    if (found.length === limit) break;
    if (!found.includes(question) && solve(question, corpus).kind !== "not-found")
      found.push(question);
  }
  return found;
}
