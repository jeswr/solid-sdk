// AUTHORED-BY Claude Opus 5.6
/** Who is waiting for whom, and when two people last wrote to each other. */
import { clockText, onDay } from "../calendar.js";
import { type Corpus, type Entry, isDraft, type Mention } from "../corpus.js";
import { amountOf, capital, clean, listed, quote, result, timesText, titleOf } from "../phrases.js";
import { isStop } from "../words.js";
import { type Answerer, asks, inPeriod } from "./common.js";
import { bestPassage, wrote } from "./passage.js";

const at = ({ date }: Entry) => date?.at ?? 0;
const newest = (a: Entry, b: Entry) => at(b) - at(a);
const nameOf = ({ people, said }: Mention) =>
  clean(people.length === 1 ? (people[0]?.name ?? said) : said, 80);
const whenSent = (entry: Entry, corpus: Corpus) =>
  `${onDay(entry.date?.day ?? "", corpus.calendar.today)}${entry.date?.time ? ` at ${clockText(entry.date.time)}` : ""}`;

function isPerson(name: string | undefined, { people }: Mention, corpus: Corpus): boolean {
  const known = name ? corpus.person(name)?.tokens.join(" ") : undefined;
  return !!known && people.some(({ tokens }) => tokens.join(" ") === known);
}
const letters = (corpus: Corpus) =>
  corpus.entries.filter(
    (entry) =>
      (entry.item.kind === "chat" || entry.item.kind === "email") && entry.date && !isDraft(entry),
  );
const thread = ({ item }: Entry) =>
  `${item.kind} ${item.kind === "email" ? item.title.replace(/^(?:(?:re|fwd?): ?)+/iu, "").toLowerCase() : (item.group ?? item.title)}`;

/** "Has Bram replied?": what that person wrote since the owner last wrote to them. */
export const replied: Answerer = (context) => {
  const { corpus, reading } = context;
  const { mentions, period } = reading;
  const [who, ...others] = mentions;
  if (!who || others.length || period) return undefined;
  if (
    !asks(
      context,
      /^(?:has|did|have) .+? (?:ever |already |even )?(?:replied|reply|answered|answer|responded|respond|(?:got|get|gotten|written|write|come|came) back)(?: to (?:me|us|my (?:last )?(?:email|message|question|text)))?(?: yet)?$|^(?:have i |did i )(?:heard|hear|had|got|get)(?: anything| a reply| an answer)? back from \S+(?: \S+)?(?: yet)?$|^(?:have i |did i )(?:had|got|get|gotten) (?:a reply|an answer|a response) from \S+(?: \S+)?(?: yet)?$/u,
    )
  )
    return undefined;
  if (/^(?:has|did|have) (?:i|we) (?:replied|reply|answer|respond)/u.test(reading.full))
    return undefined;
  const all = letters(corpus).sort(newest);
  const sent = all.find(
    ({ item }) =>
      corpus.isOwner(item.from) && item.people?.some((name) => isPerson(name, who, corpus)),
  );
  const theirs = all.filter(({ item }) => isPerson(item.from, who, corpus));
  const name = nameOf(who);
  const understood = `What ${name} wrote since you last wrote to them`;
  if (!sent) {
    const [last] = theirs;
    return last
      ? result(
          "fact",
          `Your pod has nothing you sent to ${name}, so there is nothing to reply to. ${wrote(last, [], corpus)}`,
          [last],
          understood,
        )
      : result("not-found", `Your pod has no messages between you and ${name}.`, [], understood);
  }
  // In a chat with several people, somebody's next line may be about something else.
  const since = theirs.filter((entry) => at(entry) > at(sent));
  const same = since.filter((entry) => thread(entry) === thread(sent));
  const reply = same.at(-1) ?? since.at(-1);
  const asked = `You last wrote to ${name} ${whenSent(sent, corpus)}: ${quote(bestPassage(sent, [], corpus) || titleOf(sent.item), 160)}`;
  if (!reply)
    return result(
      "fact",
      `Not yet, as far as your pod shows. ${asked.replace(/([.!?…])”$/u, "$1”")}${/[.!?…]”$/u.test(asked) ? "" : "."}`,
      [sent],
      understood,
    );
  // In a room with others, the next thing that somebody writes need not be an answer.
  const answers = same.some(({ item }) => item.kind === "email" || (item.people?.length ?? 0) < 2);
  return result(
    "fact",
    `${answers ? "Yes. " : ""}${name} has written ${timesText(since.length)} since you last wrote to them ${onDay(sent.date?.day ?? "", corpus.calendar.today)}. ${wrote(since[0] as Entry, [], corpus)}`,
    [since[0] as Entry, sent],
    understood,
  );
};

/** "Did I reply to Bram about the launch?": the owner's last word, against the other's. */
export const wroteBack: Answerer = (context) => {
  const { corpus, reading } = context;
  const { mentions, period } = reading;
  const [who, ...others] = mentions;
  if (!who || period) return undefined;
  const match = asks(
    context,
    /^(?:did|have|had) (?:i|we) (?:ever |already |even )?(?:reply|replied|respond|responded|answer|answered|(?:write|written|wrote|get|got|gotten) back)(?: to)? (\S+(?: \S+)?)(?: (?:about|on|regarding) (?:the |my |our )?(.+?))?(?: already| yet)?$/u,
  );
  if (!match) return undefined;
  const name = nameOf(who);
  const topic = corpus
    .stemsOf(match[2] ?? "")
    .filter((term) => !isStop(term) && !who.stems.includes(term));
  if (others.length && !topic.length) return undefined;
  const about = ({ title, body, side }: Entry) =>
    topic.every((term) => title.has(term) || body.has(term) || side.has(term));
  const all = corpus.entries
    .filter(({ item }) => item.kind === "chat" || item.kind === "email")
    .sort(newest);
  const toThem = (entry: Entry) =>
    corpus.isOwner(entry.item.from) &&
    !!entry.item.people?.some((one) => isPerson(one, who, corpus));
  const theirs = all.find((entry) => isPerson(entry.item.from, who, corpus) && about(entry));
  const threads = new Set(theirs ? [thread(theirs)] : []);
  const sent = all.find(
    (entry) =>
      !isDraft(entry) &&
      entry.date &&
      toThem(entry) &&
      (about(entry) || threads.has(thread(entry))),
  );
  const draft = all.find(
    (entry) => isDraft(entry) && toThem(entry) && (about(entry) || threads.has(thread(entry))),
  );
  const unsent = draft
    ? ` A draft to ${name}, ${quote(titleOf(draft.item), 80)}, has not been sent.`
    : "";
  const understood = `Whether you wrote back to ${name}`;
  if (!theirs)
    return result(
      sent ? "fact" : "not-found",
      `Your pod has no message from ${name}${topic.length ? ` about ${quote(match[2] ?? "", 60)}` : ""} to reply to.${sent ? ` ${wrote(sent, topic, corpus)}` : ""}${unsent}`,
      [...(sent ? [sent] : []), ...(draft ? [draft] : [])],
      understood,
    );
  const after = !!sent && at(sent) > at(theirs);
  return result(
    "fact",
    after
      ? `You have written since their last message. ${wrote(sent, topic, corpus)}`
      : `Not since their last message, as far as your pod shows. ${wrote(theirs, topic, corpus)}${unsent}`,
    [...(after ? [sent] : []), theirs, ...(draft ? [draft] : [])],
    understood,
  );
};

/** "Who hasn't replied to me?": the owner's own last word in each thread, with nothing after it. */
export const awaited: Answerer = (context) => {
  const { corpus, reading } = context;
  if (reading.mentions.length) return undefined;
  if (
    !asks(
      context,
      /^(?:who|what|which (?:emails?|messages?|people)) (?:am i|are we) (?:still )?waiting (?:to hear (?:back )?from|for(?: a (?:reply|response) (?:from|to))?|on)$|^who (?:has|have) not (?:yet )?(?:replied|answered|responded|got back|written back|come back)(?: to me)?(?: yet)?$|^who (?:still )?(?:owes me|needs to send me) (?:a reply|an answer|a response)$|^(?:is|are) (?:anyone|anybody|there anyone) (?:i am )?(?:still )?(?:waiting|yet) to (?:reply|hear back from)(?: to me)?$/u,
    )
  )
    return undefined;
  const { period } = reading;
  const all = letters(corpus).sort(newest);
  const seen = new Set<string>();
  // The newest message of each thread: one of the owner's own has had no answer.
  const open = all.filter((entry) => {
    const key = thread(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return corpus.isOwner(entry.item.from) && (!period || inPeriod(entry.date, period));
  });
  const understood = "Conversations in which you wrote last";
  if (!open.length)
    return result(
      "not-found",
      "In every conversation in your pod, somebody has written since you did.",
      [],
      understood,
    );
  return result(
    "list",
    `You wrote last in ${amountOf(open.length, "conversation")}: ${listed(
      open.map((entry) => {
        const people = listed(
          (entry.item.people ?? [])
            .filter((name) => !corpus.isOwner(name))
            .map((name) => clean(corpus.person(name)?.name ?? name, 60)),
          2,
        );
        return `${entry.item.kind === "email" ? quote(titleOf(entry.item), 80) : `${quote(entry.item.text ?? "", 80)} in ${quote(entry.item.group ?? entry.item.title, 60)}`}${people && people !== entry.item.group ? ` to ${people}` : ""} ${onDay(entry.date?.day ?? "", corpus.calendar.today)}`;
      }),
      4,
    )}. Your pod doesn't say which of them need an answer.`,
    open,
    understood,
  );
};

/** "When did I last speak to Carol?" */
export const lastContact: Answerer = (context) => {
  const { corpus, reading } = context;
  const { mentions, period } = reading;
  const [who, ...others] = mentions;
  if (!who || others.length || period) return undefined;
  if (
    !asks(
      context,
      /^(?:when (?:did|have) (?:i|we)|when was the last time (?:i|we)|how long (?:is it|has it been) since (?:i|we)) (?:last )?(?:speak|spoke|spoken|talk|talked|chat|chatted|write|wrote|written|message|messaged|text|texted|email|emailed|hear|heard|had contact|have contact|be in touch|in touch|been in touch)(?: (?:to|with|from))? \S+(?: \S+)?(?: last)?$|^when did \S+(?: \S+)? last (?:write|message|text|email|contact|reply)(?: (?:to )?(?:me|us))?$/u,
    )
  )
    return undefined;
  const { full } = reading;
  const kinds = /\bemail/u.test(full) ? ["email"] : ["email", "chat"];
  const theirsOnly = /\bhear|\bheard|\bwhen did (?!i\b|we\b)/u.test(full);
  const mineOnly = /\b(?:i|we) (?:last )?(?:write|wrote|written|message|text|email)/u.test(full);
  const all = letters(corpus)
    .filter(
      ({ item }) =>
        kinds.includes(item.kind) &&
        ((!mineOnly && isPerson(item.from, who, corpus)) ||
          (!theirsOnly &&
            corpus.isOwner(item.from) &&
            item.people?.some((name) => isPerson(name, who, corpus)))),
    )
    .sort(newest);
  const name = nameOf(who);
  const speaking = /\b(?:speak|spoke|spoken|talk|talked)\b/u.test(full);
  const understood = `The last ${kinds.length === 1 ? "email" : "message"} ${theirsOnly ? `from ${name}` : mineOnly ? `from you to ${name}` : `between you and ${name}`}`;
  const [last] = all;
  if (!last)
    return result(
      "not-found",
      `Your pod has no ${kinds.length === 1 ? "email" : "message"}s ${theirsOnly ? `from ${name}` : mineOnly ? `from you to ${name}` : `between you and ${name}`}.`,
      [],
      understood,
    );
  return result(
    "fact",
    `${capital(whenSent(last, corpus))}. ${wrote(last, [], corpus)}${speaking ? " Your pod only knows about messages, not calls." : ""}`,
    [last],
    understood,
  );
};
