// AUTHORED-BY Claude Opus 5.6
/** Who wrote what: chats, email and what was agreed with someone. */

import { addDays, onDay } from "../calendar.js";
import { type Corpus, type Entry, fact, isDraft, type Mention } from "../corpus.js";
import type { PodItemKind } from "../items.js";
import { measured } from "../measures.js";
import { amountOf, capital, clean, join, listed, quote, result, titleOf } from "../phrases.js";
import { stem, stemmed } from "../words.js";
import { type Answerer, about, type Context, during, inPeriod } from "./common.js";
import { bestPassage, wrote } from "./passage.js";

const SAID =
  /\b(?:say|said|saying|tell|told|ask|asks|asked|mention|mentioned|write|wrote|written|message|messaged|messages|text|texted|email|emailed|emails|answer|answered|hear|heard|suggest|suggested|think|thought|want|wants|wanted|agree|agreed|discuss|discussed|talk|talked|chat|chats|sent|send|latest from|news from)\b/gu;
const REPLY = /\b(?:reply|replied|replies)\b/gu;
/** "Did I send", "I told", "my reply" and "from me". */
const OUTGOING =
  /\b(?:did|have|had|do) (?:i|we) (?:ever |last |just )*(?:say|said|tell|told|write|written|wrote|send|sent|ask|asked|email|emailed|message|messaged|text|texted|promise|promised|answer|answered)\b|\b(?:i|we) (?:have |had |last )?(?:say|said|tell|told|write|written|wrote|sent|asked|email|emailed|messaged|texted|promise|promised)\b|\bmy (?:answer\b|(?:messages?|emails?) to\b)|(?<!\b(?:want|wants|need|needs|expect|expects|waiting for) )\bfrom me\b/gu;
/** "Did I get", "sent me" and "to me". */
const INCOMING =
  /\b(?:get|got|gotten|receive|received)\b|\b(?:have|had) (?:i|we) had\b|\b(?:sent|send|to|told|tell|asked|ask|emailed|messaged|texted|wrote|write|email|message|text) (?:me|us)\b/gu;
const WHO_WROTE =
  /\bwho (?:has |have |did )?(?:just |last |recently |else )?(emailed|messaged|texted|wrote|written|contacted|sent)\b/gu;

interface Parties {
  readonly senders: readonly Mention[];
  readonly recipients: readonly Mention[];
  /** Names that a message is about, not from. */
  readonly topics: readonly Mention[];
}
/** What each name is to the message, by the word before it. */
function partiesOf({ reading }: Context, outgoing: boolean): Parties {
  const { mentions, tokens } = reading;
  const parties = { senders: [], recipients: [], topics: [] } as Record<keyof Parties, Mention[]>;
  let last: keyof Parties | undefined;
  for (const mention of mentions) {
    const at = tokens.findIndex((token) => stem(token.word) === mention.stems[0]);
    const word = tokens[at - 1]?.word;
    if (word === "from" || word === "by") last = "senders";
    else if (word === "to") last = "recipients";
    else if (word === "about" || (last && word !== "and" && word !== "or")) last = "topics";
    else last ??= outgoing ? "recipients" : "senders";
    parties[last].push(mention);
  }
  return parties;
}

const nameOf = (mention: Mention) =>
  mention.people.length === 1
    ? clean(mention.people[0]?.name ?? mention.said, 80)
    : clean(mention.said, 80);

export const messages: Answerer = (context) => {
  const { corpus, reading, claims } = context;
  const { full, mentions, kind } = reading;
  let { period } = reading;
  const byKind = kind?.kinds.some((name) => name === "email" || name === "chat") ?? false;
  const whoWrote = claims.says(WHO_WROTE) && !mentions.length && !byKind;
  const talk = claims.says(SAID) || full.search(REPLY) >= 0;
  // "Anything from Dana?" is about what she sent.
  const anything = !kind && /\b(?:anything|something) from\b/u.test(full);
  const drafts = claims.says(/\bdrafts\b|\bunsent\b/gu);
  if (!(byKind || drafts || whoWrote || anything || (mentions.length && talk))) return undefined;
  if (/\bwhen (?:is|are|do|does|will)\b/u.test(full)) return undefined;
  const counting = /\bhow many\b/u.test(full);
  if (counting && !byKind) return undefined;
  // "What did Bob want to buy" and tasks to "tell" somebody belong to other answers.
  const telling = mentions.length > 0 && /\bdid (?:i|we) (?:tell|say)\b/u.test(full);
  if (!byKind && kind && !kind.kinds.includes("chat") && !telling) return undefined;
  // "Did Maya ask me a question?" is about a question mark, and not about that word.
  const question = claims.says(/\bask(?:ed)? (?:me |us )?(?:an?|any|some|the) questions?\b/gu);
  claims.period();
  claims.says(/\b(?:or|anyone|anybody|someone|somebody)\b/gu);
  const kinds: readonly PodItemKind[] =
    claims.says(/\bin (?:the |my )?(?:\w+ )?chat\b/gu) || /\bchats?\b/u.test(full)
      ? ["chat"]
      : /\bemail(?:s|ed)?\b/u.test(full)
        ? ["email"]
        : ["chat", "email"];
  const unread = claims.says(
    /\bunread\b|\bnot (?:i |we )?(?:yet )?(?:read|opened)\b|\bnew (?=emails?\b|messages?\b|mails?\b|texts\b|chats?\b)/gu,
  );
  // Only for email is it known what has been read.
  if (unread && !kinds.includes("email"))
    return result(
      "not-found",
      "Your pod doesn't say which chats you have read.",
      [],
      "Unread chats",
    );
  const outgoing =
    !unread && (claims.says(OUTGOING) || /\b(?:did|have|had) (?:i|we) repl|\bmy repl/u.test(full));
  const incoming = claims.says(INCOMING) && !outgoing;
  const { senders, recipients, topics } = partiesOf(context, outgoing);
  // Something sent to somebody is by the owner, unless it says who else it is from.
  const mine = outgoing || (recipients.length > 0 && !senders.length);
  const mutual =
    claims.says(/\b(?:agree|agreed|discuss|discussed|talk|talked|chat|decided?|between)\b/gu) ||
    (mentions.length > 0 && claims.says(/\bwith\b/gu));
  const drop = stemmed(
    "message messag chat email text answer hear heard suggest think thought agree discuss agreed send unread latest told read receiv open anyth contact draft unsent",
  );
  // Whether a message is a reply to another one is not known.
  const replied = /^(?:did|have|has|had)\b.*\brepl(?:y|ied)\b|\bwho\b.*\brepl(?:y|ied)\b/u.test(
    full,
  );
  let terms = [
    ...new Set([
      ...reading.terms.filter(
        (term) => !drop.has(term) && term !== "reply" && !(question && term === "question"),
      ),
      ...(telling && !byKind ? reading.kindStems : []),
      ...topics.flatMap(({ stems }) => stems),
    ]),
  ];
  const isOne = (name: string | undefined, of: readonly Mention[]) => {
    const person = name ? corpus.person(name)?.tokens.join(" ") : undefined;
    return of.some(({ people }) => people.some(({ tokens }) => tokens.join(" ") === person));
  };
  const from = () =>
    corpus.entries.filter((entry) => {
      const { item, date } = entry;
      // What was never sent is not one of anybody's emails.
      if (isDraft(entry) !== drafts) return false;
      if (drafts)
        return !mentions.length || (item.people ?? []).some((name) => isOne(name, mentions));
      if (
        !kinds.includes(item.kind) ||
        (unread && item.kind !== "email") ||
        (period && !inPeriod(date, period))
      )
        return false;
      if (question && !item.text?.includes("?")) return false;
      const status = fact(item, "status")?.value.toLowerCase();
      if (unread && status !== "unread") return false;
      const own = corpus.isOwner(item.from);
      const to = (item.people ?? []).some((name) => isOne(name, recipients));
      if (mutual) {
        const parties = [...senders, ...recipients];
        return (
          !parties.length ||
          isOne(item.from, parties) ||
          (own && (item.people ?? []).some((name) => isOne(name, parties)))
        );
      }
      if (mine) return own && (!recipients.length || to);
      if (senders.length) return isOne(item.from, senders) && (!recipients.length || to);
      return !(incoming || whoWrote) || (!!item.from && !own);
    });
  const matching = (entries: readonly Entry[]) =>
    entries.map((entry) => ({ entry, ...corpus.relevance(entry, terms) })).filter(({ all }) => all);
  let matches = matching(from());
  const weekday =
    /\b(?:about|for)\b(?:.* on)? ((?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?! \d)/u.exec(
      full,
    )?.[1];
  if (!matches.length && weekday) {
    // "What did we agree about Saturday?" is about what was said of it, not on it.
    const before = { terms, period };
    terms = [...terms, stem(weekday)];
    period = undefined;
    matches = matching(from());
    if (!matches.length) ({ terms, period } = before);
  }
  claims.terms(terms);
  if (!replied) claims.says(REPLY);
  const by = join(senders.map(nameOf));
  const to = join(recipients.map(nameOf));
  const person = mutual ? join([...senders, ...recipients].map(nameOf)) : mine ? to : by;
  const party = drafts
    ? mentions.length
      ? ` to ${join(mentions.map(nameOf))}`
      : ""
    : mutual
      ? person && ` between you and ${person}`
      : `${mine ? " from you" : by ? ` from ${by}` : incoming ? " to you" : ""}${to ? ` to ${to}` : ""}`;
  const noun = drafts
    ? "draft"
    : unread || (kinds.length === 1 && kinds[0] === "email")
      ? "email"
      : "message";
  const subject = about(reading, terms);
  const when = during(period).replace(/^, /u, " ");
  const understood = `${capital(unread ? `unread ${noun}s` : `${noun}s`)}${party}${subject}${during(period)}`;
  if (!matches.length) {
    // "Have I sent the slides to Bram?" when the email with them is still a draft.
    const waiting =
      mine && !drafts && kinds.includes("email")
        ? matching(corpus.entries.filter(isDraft)).find(
            ({ entry: { item } }) =>
              !recipients.length || (item.people ?? []).some((name) => isOne(name, recipients)),
          )?.entry
        : undefined;
    if (waiting) {
      const words = bestPassage(waiting, terms, corpus);
      return result(
        "fact",
        `Your pod has no ${noun}${party}${subject}${when}. Your draft ${quote(titleOf(waiting.item), 100)} has not been sent${words ? `. It says: ${quote(words, 320)}` : "."}`,
        [waiting],
        understood,
      );
    }
    // Someone may have been asked about in words the messages do not use: leave that to the text.
    if (terms.length && !byKind && terms.every((term) => corpus.knows(term))) return undefined;
    if (!mentions.length && terms.length) return undefined;
    return result(
      "not-found",
      unread
        ? `You have no unread ${noun}s${by ? ` from ${by}` : ""}${subject}${when}.`
        : `Your pod has no ${noun}${party}${subject}${when}.`,
      [],
      understood,
    );
  }
  const newest = claims.says(/\b(?:last|latest|newest|most recent|recent|recently)\b/gu);
  const recent = !terms.length || newest;
  const asked = [...terms];
  // Words in the message itself beat a match on the name of the chat it is in.
  const said = matches.filter(({ entry }) =>
    terms.some(
      (term) => entry.body.has(term) || (entry.item.kind === "email" && entry.title.has(term)),
    ),
  );
  const latest = (a: Entry, b: Entry) => (b.date?.at ?? 0) - (a.date?.at ?? 0);
  const pool = said.length && !recent ? said : matches;
  const shown = pool.map(({ entry }) => entry).sort(latest);
  const all = [
    ...shown,
    ...matches
      .map(({ entry }) => entry)
      .filter((entry) => !shown.includes(entry))
      .sort(latest),
  ];
  if (whoWrote) {
    const names = [...new Set(all.map(({ item }) => clean(item.from ?? "Someone", 80)))];
    return result(
      "list",
      `${listed(names, 6)} wrote to you${subject}${when}.`,
      all,
      `The people who sent you ${noun}s${during(period)}`,
    );
  }
  if (outgoing && /\bwhom? (?:did|have) (?:i|we)\b/u.test(full)) {
    const names = [...new Set(all.flatMap(({ item }) => item.people ?? []))].map((name) =>
      clean(name, 80),
    );
    if (names.length)
      return result(
        "list",
        `You wrote to ${listed(names, 6)}${subject}${when}.`,
        all,
        `The people you sent ${noun}s to${during(period)}`,
      );
  }
  const [first] = shown as [Entry];
  if (
    !drafts &&
    (/\b(?:last|latest|newest|most recent)\b/u.test(full) || (all.length === 1 && !counting))
  )
    return result("fact", wrote(first, asked, corpus), [first], understood);
  if (byKind || drafts || counting || !mentions.length) {
    const names = shown
      .slice(0, 3)
      .map((entry) => summary(entry, corpus, !by || senders.length > 1 || mine || mutual));
    const lead =
      unread || drafts
        ? "You have"
        : mutual && person
          ? `You and ${person} have`
          : mine
            ? "You sent"
            : by
              ? `${by} sent${to ? "" : " you"}`
              : incoming
                ? "You received"
                : "Your pod has";
    return measured(
      result(
        counting ? "total" : "list",
        `${lead} ${amountOf(all.length, unread ? `unread ${noun}` : noun)}${unread && by ? ` from ${by}` : ""}${drafts ? party : to && !mutual ? ` to ${to}` : ""}${subject}${when}. ${all.length > 3 ? "The latest are" : all.length === 1 ? "It is" : "They are"} ${names.length > 1 ? `${names.slice(0, -1).join("; ")}; and ${names.at(-1)}` : names[0]}.`,
        all,
        understood,
      ),
      { amount: all.length, exact: true },
    );
  }
  // The latest of each person who was asked about, or the latest two of the only one.
  const each = senders.flatMap(
    (sender) => shown.find(({ item }) => isOne(item.from, [sender])) ?? [],
  );
  const told = senders.length > 1 && !mutual ? each : shown.slice(0, 2);
  return result(
    "list",
    told.map((entry) => wrote(entry, asked, corpus)).join(" "),
    [...new Set([...told, ...all])],
    understood,
  );
};

const summary = (entry: Entry, corpus: Corpus, named: boolean) =>
  entry.item.kind === "email"
    ? `${quote(titleOf(entry.item), 100)}${named && entry.item.from && !corpus.isOwner(entry.item.from) ? ` from ${clean(entry.item.from, 60)}` : ""}`
    : `${quote(entry.item.text ?? entry.item.title, 100)}${named && entry.item.from && !corpus.isOwner(entry.item.from) ? ` from ${clean(entry.item.from, 60)}` : ""}`;

const subjectOf = (title: string) => title.replace(/^(?:(?:re|fwd?): ?)+/iu, "").toLowerCase();
/** "Which emails do I need to reply to?": those from a contact with nothing from the owner since. */
export const unanswered: Answerer = ({ corpus, reading, claims }) => {
  const { full, mentions, period } = reading;
  const asks =
    /\b(?:need|have|got|should|must|ought) (?:i |we )?(?:to )?(?:reply|respond|answer|write back)\b|\bnot (?:i |we |yet )*(?:replied|responded|answered|written back)\b|\b(?:unanswered|unreplied)\b|\bneeds? (?:a|my) (?:reply|answer|response)\b/u;
  if (!asks.test(full) || mentions.length || period) return undefined;
  const drop = stemmed(
    "reply replied respond responded answer answered unanswered unreplied write written back email mail message response",
  );
  if (reading.terms.some((term) => !drop.has(term))) return undefined;
  const emails = corpus.entries.filter((entry) => entry.item.kind === "email" && entry.date);
  const own = emails.filter((entry) => corpus.isOwner(entry.item.from) && !isDraft(entry));
  const contact = (name = "") =>
    corpus.entries.some(
      ({ item }) =>
        item.kind === "contact" && corpus.person(item.title)?.name === corpus.person(name)?.name,
    );
  const at = ({ date }: Entry) => date?.at ?? 0;
  const waiting = emails
    .filter(
      (entry) =>
        !isDraft(entry) &&
        !corpus.isOwner(entry.item.from) &&
        !!corpus.person(entry.item.from ?? "") &&
        contact(entry.item.from) &&
        !own.some(
          (sent) =>
            at(sent) >= at(entry) &&
            (subjectOf(sent.item.title) === subjectOf(entry.item.title) ||
              sent.item.people?.includes(entry.item.from ?? "")),
        ),
    )
    .sort((a, b) => at(b) - at(a));
  claims.terms(drop);
  claims.says(/\b(?:need|have|got|should|must|ought|not|yet|still)\b/gu);
  const understood = "Emails from your contacts that you have not written back to";
  // In a chat, the owner is next when somebody else has the last word.
  const rooms = new Map<string, Entry>();
  if (!/\bemails?\b|\bmails?\b/u.test(full))
    for (const entry of corpus.entries) {
      if (entry.item.kind !== "chat" || !entry.date) continue;
      const room = entry.item.group ?? entry.item.title;
      if (at(entry) >= at(rooms.get(room) ?? entry)) rooms.set(room, entry);
    }
  const since = addDays(corpus.calendar.today, -30);
  const chats = [...rooms]
    .filter(
      ([, { item, date }]) => item.from && !corpus.isOwner(item.from) && (date?.day ?? "") >= since,
    )
    .sort(([, a], [, b]) => at(b) - at(a));
  const open = chats.length
    ? ` In chats, somebody else wrote last: ${listed(
        chats.map(
          ([room, { item, date }]) =>
            `${clean(item.from ?? "", 60)}${room === item.from ? "" : ` in ${quote(room, 40)}`} ${onDay(date?.day ?? "", corpus.calendar.today)}, ${quote(item.text ?? "", 90)}`,
        ),
        5,
      )}.`
    : "";
  const strangers = emails.filter(
    ({ item, date }) =>
      item.from && !corpus.isOwner(item.from) && !contact(item.from) && (date?.day ?? "") >= since,
  ).length;
  const left = strangers
    ? ` That leaves out ${amountOf(strangers, "email")} of the last 30 days from senders who aren't in your contacts.`
    : "";
  if (!waiting.length && chats.length)
    return result(
      "list",
      `You have written back to every email from your contacts.${open}${left}`,
      chats.map(([, entry]) => entry),
      `${understood}, and chats`,
    );
  if (!waiting.length)
    return emails.some(({ item }) => !corpus.isOwner(item.from) && contact(item.from))
      ? result(
          "not-found",
          "You have written back to every email from your contacts.",
          [],
          understood,
        )
      : undefined;
  return result(
    "list",
    `You have not written back to ${listed(
      waiting.map(
        ({ item, date }) =>
          `${quote(titleOf(item), 80)} from ${clean(item.from ?? "", 80)} ${onDay(date?.day ?? "", corpus.calendar.today)}`,
      ),
      5,
    )}.${open} Your pod doesn't say which of them need an answer.${left}`,
    [...waiting, ...chats.map(([, entry]) => entry)],
    chats.length ? `${understood}, and chats` : understood,
  );
};
