// AUTHORED-BY Claude Opus 5.6
/** Who wrote what: chats, email and what was agreed with someone. */
import { onDay } from "../calendar.js";
import { type Corpus, type Entry, fact } from "../corpus.js";
import type { PodItemKind } from "../items.js";
import { amountOf, capital, clean, quote, result, titleOf } from "../phrases.js";
import { type Answerer, about, during, inPeriod } from "./common.js";
import { bestPassage } from "./text.js";

const SAID =
  /\b(?:say|said|saying|tell|told|ask|asks|asked|mention|mentioned|write|wrote|written|message|messaged|messages|text|texted|email|emailed|emails|reply|replied|answer|answered|hear|heard|suggest|suggested|think|thought|want|wants|wanted|agree|agreed|discuss|discussed|talk|talked|chat|chats|sent|send)\b/u;

export const messages: Answerer = ({ corpus, reading }) => {
  const { full, mentions, period, kind } = reading;
  const [mention] = mentions;
  const byKind = kind?.kinds.some((name) => name === "email" || name === "chat") ?? false;
  if (!(byKind || (mention && SAID.test(full))) || /\bwhen (?:is|are|do|does|will)\b/u.test(full))
    return undefined;
  if (/\bhow many\b/u.test(full) && !byKind) return undefined;
  // "What did Bob want to buy" and tasks to "tell" somebody belong to other answers.
  if (!byKind && kind && !kind.kinds.includes("chat")) return undefined;
  const kinds: readonly PodItemKind[] =
    /\bin (?:the |my )?(?:\w+ )?chat\b/u.test(full) || /\bchats?\b/u.test(full)
      ? ["chat"]
      : /\bemail(?:s|ed)?\b/u.test(full)
        ? ["email"]
        : ["chat", "email"];
  const unread = /\bunread\b|\bnot read\b/u.test(full);
  const drop = new Set([
    "message",
    "messag",
    "chat",
    "email",
    "text",
    "reply",
    "answer",
    "hear",
    "heard",
    "suggest",
    "think",
    "thought",
    "agree",
    "discuss",
    "agreed",
    "send",
    "unread",
    "latest",
    "told",
    "read",
    "room",
    "conversation",
  ]);
  const terms = reading.terms.filter((term) => !drop.has(term));
  const names = new Set((mention?.people ?? []).map(({ tokens }) => tokens.join(" ")));
  const isThem = (name: string | undefined) =>
    !!name && names.has(corpus.person(name)?.tokens.join(" ") ?? "");
  const mine =
    /\b(?:did|have|had) i\b|\bi (?:say|said|tell|told|write|wrote|sent|asked|email(?:ed)?|promised?)\b|\bmy (?:reply|answer|message)\b/u.test(
      full,
    );
  const mutual =
    /\b(?:agree|agreed|discuss|discussed|talk|talked|chat|decided?)\b/u.test(full) ||
    /\bwith\b/u.test(full);
  const within = corpus.entries.filter(({ item, date }) => {
    if (!kinds.includes(item.kind) || (period && !inPeriod(date, period))) return false;
    if (unread && fact(item, "status")?.value.toLowerCase() !== "unread") return false;
    if (!mention) return !mine || corpus.isOwner(item.from);
    const toThem = corpus.isOwner(item.from) && (item.people ?? []).some(isThem);
    return mutual ? isThem(item.from) || toThem : mine ? toThem : isThem(item.from);
  });
  const matches = within
    .map((entry) => ({ entry, ...corpus.relevance(entry, terms) }))
    .filter(({ all }) => all);
  const person = mention
    ? mention.people.length === 1
      ? clean(mention.people[0]?.name ?? "", 80)
      : clean(mention.said, 80)
    : "";
  const noun = kinds.length === 1 && kinds[0] === "email" ? "email" : "message";
  const understood = `${capital(unread ? `unread ${noun}s` : `${noun}s`)}${person ? (mutual ? ` between you and ${person}` : mine ? ` from you to ${person}` : ` from ${person}`) : mine ? " from you" : ""}${terms.length ? about({ ...reading, mentions: [] }) : ""}${during(period)}`;
  if (!matches.length) {
    // Someone may have been asked about in words the messages do not use: leave that to the text.
    if (terms.length && !byKind && terms.every((term) => corpus.knows(term))) return undefined;
    if (!mention && terms.length) return undefined;
    const subject = terms.length ? about({ ...reading, mentions: [] }) : "";
    return result(
      "not-found",
      unread && !within.length
        ? `You have no unread ${noun}s${during(period).replace(/^, /u, " ")}.`
        : `Your pod has no ${noun} ${person ? (mine ? `from you to ${person}` : `from ${person}`) : ""}${subject}${during(period).replace(/^, /u, " ")}.`.replace(
            /\s+/gu,
            " ",
          ),
      [],
      understood,
    );
  }
  const recent = !terms.length || /\b(?:last|latest|newest|most recent)\b/u.test(full);
  const asked = [...terms];
  // Words in the message itself beat a match on the name of the chat it is in.
  const said = matches.filter(({ entry }) =>
    terms.some(
      (term) => entry.body.has(term) || (entry.item.kind === "email" && entry.title.has(term)),
    ),
  );
  const pool = said.length && !recent ? said : matches;
  pool.sort((a, b) => (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0));
  const shown = pool.map(({ entry }) => entry);
  const rest = matches
    .map(({ entry }) => entry)
    .filter((entry) => !shown.includes(entry))
    .sort((a, b) => (b.date?.at ?? 0) - (a.date?.at ?? 0));
  const all = [...shown, ...rest];
  const [first] = shown as [Entry];
  const single = /\b(?:last|latest|newest|most recent)\b/u.test(full) || all.length === 1;
  if (single) return result("fact", said1(first, asked, corpus), [first], understood);
  const count = byKind || /\bhow many\b/u.test(full);
  if (count || !mention) {
    const names = shown.slice(0, 3).map((entry) => summary(entry, corpus));
    return result(
      /\bhow many\b/u.test(full) ? "total" : "list",
      `${unread ? "You have" : person ? (mutual ? `You and ${person} have` : mine ? "You sent" : `${person} sent you`) : "Your pod has"} ${amountOf(all.length, unread ? `unread ${noun}` : noun)}${terms.length ? about({ ...reading, mentions: [] }) : ""}${during(period).replace(/^, /u, " ")}. ${all.length > 3 ? "The latest are" : all.length === 1 ? "It is" : "They are"} ${names.length > 1 ? `${names.slice(0, -1).join("; ")}; and ${names.at(-1)}` : names[0]}.`,
      all,
      understood,
    );
  }
  const text = shown.slice(0, 2).map((entry) => said1(entry, asked, corpus));
  return result("list", text.join(" "), all, understood);
};

const summary = (entry: Entry, corpus: Corpus) =>
  entry.item.kind === "email"
    ? `${quote(titleOf(entry.item), 100)}${entry.item.from && !corpus.isOwner(entry.item.from) ? ` from ${clean(entry.item.from, 60)}` : ""}`
    : `${quote(entry.item.text ?? entry.item.title, 100)}${entry.item.from && !corpus.isOwner(entry.item.from) ? ` from ${clean(entry.item.from, 60)}` : ""}`;

/** "Bob Meadow wrote in Lisbon weekend yesterday: “…”" */
export function said1(entry: Entry, terms: readonly string[], corpus: Corpus): string {
  const { item } = entry;
  const author = corpus.isOwner(item.from) ? "You" : clean(item.from ?? "Someone", 80);
  const place =
    item.kind === "email"
      ? ` in ${quote(titleOf(item), 100)}`
      : item.group && item.group !== item.from
        ? ` in ${quote(item.group, 80)}`
        : "";
  const when = entry.date ? ` ${onDay(entry.date.day, corpus.calendar.today)}` : "";
  return `${author} wrote${place}${when}: ${quote(bestPassage(entry, terms, corpus) || titleOf(item), 320)}`;
}
