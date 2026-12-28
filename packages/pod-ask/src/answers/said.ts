// AUTHORED-BY Claude Opus 5.6
/**
 * Things that a chat or an email says in other words than the question: "When will Sam arrive?" and
 * "should be with you about 20 past 7". It runs only when nothing else answered. Every word of the
 * question has to be in the message, or be one that the message says in another way, and the answer
 * is always the message itself, with who wrote it and when.
 */

import { onDay } from "../calendar.js";
import type { Corpus, Entry } from "../corpus.js";
import { isDraft } from "../corpus.js";
import type { PodAnswer } from "../items.js";
import { clean, quote, result, titleOf } from "../phrases.js";
import type { Reading } from "../reading.js";
import { fold, isStop, stem, stems } from "../words.js";
import { isOfTime, MOMENT, PRICE } from "./moments.js";
import { ended, linesOf } from "./passage.js";
import { isWary } from "./wary.js";

/** Different names of one thing. */
const SAME = [
  "sofa settee couch",
  "parcel package delivery order",
  "glasses specs spectacles",
  "boots shoes trainers",
  "lamp light",
  "car skoda mot",
  "doctor gp surgery consultant dr",
  "hospital consultant surgery clinic",
  "dog puppy pet pets",
  "cat kitten",
  "school pupils",
  "club group",
  "dinner tea supper",
  "pudding dessert trifle cake",
  "science chem chemistry physics biology",
  "test exam mock results grade",
  "heating boiler radiator",
  "football match",
  "drive lift",
  "swimming pool swim session",
  "padlock code combination",
  "rubbish bins bin waste collection recycling",
  "holiday cottage trip",
  "raise pay",
  "baby newborn",
  "garage motors autos",
  "landlord rent",
  "boss manager",
  "flooring floor carpet",
  "decorator decorating painter",
  "hallway hall landing",
  "play musical panto audition",
  "aunt auntie",
  "family house household",
  "dad father",
  "mum mother",
  "treatment physio tablets",
].map((group) => new Set(group.split(" ").map(stem)));

interface Wording {
  /** The question, and which of its words this accounts for. */
  readonly asks: RegExp;
  /** How a message says it. */
  readonly says: RegExp;
}
const WORDINGS: readonly Wording[] = [
  {
    asks: /\b(?:arriv\w+|get here|turn(?:ing)? up|here|come|coming|late)\b/u,
    says: /\b(?:be with you|running (?:a bit |very )?(?:late|behind)|on (?:my|our) way|there (?:by|at|in|about))\b/iu,
  },
  {
    asks: /\bexpect\b/u,
    says: /\b(?:be (?:there|here|with you)|arriv\w+) (?:at|by|about|around|from|between)\b/iu,
  },
  {
    asks: /\b(?:set sail|sail|set off|depart|leave)\b/u,
    says: /\b(?:departs?|leaves?|sails?|sets? (?:off|sail)|(?:departure|sailing) (?:is|at))\b/iu,
  },
  {
    asks: /\b(?:leave|left|put|stash(?:ed)?|hide|hidden)\b/u,
    says: /\b(?:left|put|stashed|hid|popped)\b.{1,60}\b(?:in|on|under|behind|by|at|with|inside|next to)\b/iu,
  },
  { asks: /\b(?:collected|collect|picked up)\b/u, says: /\bpicked up\b|\bcollected\b/iu },
  {
    asks: /\b(?:allerg\w+|can not eat)\b/u,
    says: /\bcan['’]?t (?:do|have|eat)\b|\ballerg|\bepipen\b|\bintoleran/iu,
  },
  { asks: /\b(?:cost|price|charge|charging|pay|quote)\b/u, says: PRICE },
  {
    asks: /\b(?:owe|owed|left to pay|still to pay)\b/u,
    says: /\b(?:outstanding|balance|remaining|still to pay|left to pay)\b/iu,
  },
  {
    asks: /\b(?:repaid|(?:paid|pay|given|give) (?:(?:me|you|us|it) )?back|repay)\b/u,
    says: /\b(?:pinged|sent|transferred|paid)\b.{0,40}\bback\b/iu,
  },
  {
    asks: /\b(?:successful|get the job|got the job|get the (?:role|place))\b/u,
    says: /\bgot (?:it|the job|the place|in)\b|\bwas offered\b|\boffered me\b/iu,
  },
  {
    asks: /\b(?:begin|start|starting)\b/u,
    says: /\b(?:start|starts|starting|begin|begins|first day)\b/iu,
  },
  {
    asks: /\b(?:moving|move)(?: house| home| in)?\b/u,
    says: /\b(?:completion|completing|moving (?:in|house|day)|we move|get the keys)\b/iu,
  },
  {
    asks: /\b(?:close|closes|closed|closing|shut|shuts)\b/u,
    says: /\b(?:shut|shuts|shutting|closed?|closes|closing)\b/iu,
  },
  {
    asks: /\b(?:pass|passed)\b/u,
    says: /\b(?:sailed through|passed|got through|flew through|failed)\b/iu,
  },
  {
    asks: /\b(?:still )?(?:coming|joining(?: us)?|be there|come)\b/u,
    says: /\b(?:count me in|count us in|give .{1,30} a miss|can['’]?t make|won['’]?t make|staying put|staying home|we['’]?ll be there|i['’]?ll be there|not coming)\b/iu,
  },
  {
    asks: /\b(?:raise|pay rise)\b/u,
    says: /\bpay (?:award|rise|increase)\b/iu,
  },
  {
    asks: /\bagree(?:d)?(?: to)?\b|\ballow(?:ed)?\b/u,
    says: /\b(?:approved|agreed|happy to|signed off|has been granted)\b/iu,
  },
  {
    asks: /\bput(?:ting)? up\b|\bincreas\w+\b|\bgoing up\b/u,
    says: /\b(?:stays? (?:as it is|the same)|going up|will (?:rise|increase|go up)|increas\w+)\b/iu,
  },
  {
    asks: /\b(?:want|wants|like|would like)\b/u,
    says: /\b(?:i['’]?d (?:really )?(?:like|love)|(?:he|she|they)['’]?d (?:really )?(?:like|love))\b/iu,
  },
  { asks: /\b(?:catching|going round|going around)\b/u, says: /\b(?:going (?:a?round))\b/iu },
  { asks: /\b(?:mood|feeling)\b/u, says: /\bfeel(?:ing|s)?\b/iu },
  { asks: /\b(?:reading|read)\b/u, says: /\b(?:majority says|next book|reading)\b/iu },
  {
    asks: /\b(?:weigh|heavy|weight)\b/u,
    says: /\b\d+ ?lbs?\b/iu,
  },
  {
    asks: /\bhow long (?:until|before|will|is|for)\b.*\b(?:get|arrive|come|new)\b/u,
    says: /\b(?:reach you|be with you|arrive|with you) (?:with)?in\b/iu,
  },
  {
    asks: /\b(?:home|back)\b/u,
    says: /\b(?:away|off) .{0,40}\b(?:until|till?) |\b(?:back|return|home) (?:on|by|at|in|from) |\breturn\b/iu,
  },
  {
    asks: /\bhow (?:did|has) .{1,40}\b(?:do|done|did|get on|go)\b/u,
    says: /\bgot (?:an?|\d)\b|\b(?:passed|failed|merit|distinction|nothing (?:nasty|serious)|all clear|went (?:well|badly|really well|fine|ok))\b/iu,
  },
  {
    asks: /\b(?:wrong|happened|matter|ill|poorly|sick)\b/u,
    says: /\b(?:come down with|came down with|sprained|broken?|broke|twisted|got (?:flu|covid|a cold)|poorly|norovirus)\b/iu,
  },
  {
    asks: /\b(?:anything )?serious\b/u,
    says: /\bnothing (?:nasty|serious|to worry)\b|\bserious\b/iu,
  },
  {
    asks: /\b(?:have|need) to (?:see|go|come|do)\b/u,
    says: /\b(?:no need to|don['’]?t need to|need to|have to)\b/iu,
  },
  {
    asks: /\b(?:insurers?|insurance|claim)\b/u,
    says: /\b(?:settlement|settle|pay out|payout|rejected|declined)\b/iu,
  },
  {
    asks: /\b(?:scrapped|called off|cancell?ed|running)\b/u,
    says: /\b(?:cancell?ed|called off|scrapped|won['’]?t be running)\b/iu,
  },
  {
    asks: /\b(?:replac\w+|changing|need(?:s)? (?:doing|fixing))\b/u,
    says: /\b(?:want replacing|need replacing|needs? (?:a )?new|need changing|getting low)\b/iu,
  },
  {
    asks: /\bwhat (?:does|did|will) .{1,40}\b(?:want|charge)\b/u,
    says: /\b(?:charge|quote|cost|price)\w*\b.{0,20}[£$€]\s?\d/iu,
  },
  {
    asks: /\b(?:part|role) .{0,20}\bget\b|\bwhat (?:part|role)\b/u,
    says: /\bwill be (?:our|playing)\b|\b(?:got the part|cast as|playing the part)\b/iu,
  },
  {
    asks: /\b(?:fix|repair|mend)\b/u,
    says: /\bneeds? (?:a |an )?new\b|\bto (?:fix|repair|mend)\b/iu,
  },
  { asks: /\b(?:coming )?back\b/u, says: /\bcan (?:do it|come) (?:on )?(?=\p{L}|\d)/iu },
  {
    asks: /\bis there\b/u,
    says: /\bno (?:session|training|practice|lesson|class|club)\b/iu,
  },
  {
    asks: /\b(?:making|bringing)\b/u,
    says: /\b(?:i['’]?ll|i shall|i will|i['’]?m) (?:bring|make|making|bringing)\b/iu,
  },
  {
    asks: /\b(?:be )?(?:home|back) for\b/u,
    says: /\bdon['’]?t wait (?:up )?for me\b|\bwon['’]?t be (?:home|back)\b/iu,
  },
  { asks: /\bbring\b/u, says: /\b(?:no (?:pets|dogs)|bring|pets welcome|dogs welcome)\b/iu },
];
/** What asks or offers, and what is only a perhaps, is no answer. */
const UNSURE =
  /\?|\b(?:maybe|perhaps|might|could be|not sure|thinking|who knows|reckons?|hoping|hopefully|fingers crossed|shall we|tempted|wish me luck|if)\b/iu;
/** What a sentence tells about, where that is not who wrote it: "The parcel should", "Ben failed". */
const SUBJECT =
  /^(?:(?:[Tt]he|[Aa]n?|[Hh]is|[Hh]er|[Yy]our|[Tt]heir) (\p{L}+(?: \p{L}+)?)|(?!(?:I|We|It|This|That|Just|Should|Count|Got|Have|Will|Can|Been|Was|Am|Never)\b)(\p{Lu}\p{Ll}+) (?:has|is|was|will|had|can|can['’]t|won['’]t|got|sailed|\p{L}+ed)\b)/u;
const ADVERT = /\b\d+% off\b|\bshop now\b|\bunsubscribe\b/iu;

/** Everything on the contact card of who wrote it: "plumber", or "next door neighbour". */
const cardOf = ({ item }: Entry, corpus: Corpus): ReadonlySet<string> => {
  const name = corpus.person(item.from ?? "")?.name;
  const card = corpus.entries.find(
    (entry) => entry.item.kind === "contact" && entry.item.title === name,
  );
  return new Set(card ? [...card.side, ...card.body.keys()] : []);
};

const group = (term: string) => SAME.find((words) => words.has(term));

/** "My sister" stays a word that nothing says, unless a contact card says who that is. */
export function said(reading: Reading, corpus: Corpus): PodAnswer | undefined {
  const { full, mentions, period, tokens } = reading;
  const wordings = WORDINGS.filter(({ asks }) => asks.test(full));
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const dated = (start: number, end: number) =>
    reading.taken.some(([from, to]) => start >= from && end <= to);
  const open = tokens.filter(
    ({ word, start, end }) =>
      !isStop(word) &&
      !dated(start, end) &&
      !/^(?:much|many|time|day|date|new|still|now|long|will|big|come|get|go)$/u.test(word) &&
      !names.has(reading.termOf({ word, start, end })),
  );
  /** The words that are left to find once a message has used these other wordings. */
  const thingsWith = (used: readonly Wording[]) => {
    const taken = used.flatMap(({ asks }) => (asks.exec(full)?.[0] ?? "").split(" "));
    return [
      ...new Set(
        open.flatMap((token) => (taken.includes(token.word) ? [] : reading.termOf(token))),
      ),
    ];
  };
  const asked = tokens.flatMap((token) => reading.termOf(token));
  const asksWhen = /^(?:and )?(?:when|what (?:time|day|date))\b/u.test(full);
  const asksPrice = /^(?:and )?how much\b/u.test(full);
  const asksWhy = /^why\b/u.test(full);
  const hits: { entry: Entry; text: string; score: number; sure: boolean }[] = [];
  for (const entry of corpus.entries) {
    const { item, title, side } = entry;
    if ((item.kind !== "chat" && item.kind !== "email") || !item.text || !entry.date) continue;
    // Nothing is known yet of what is written after the time that this is asked at.
    if (entry.date.at > corpus.calendar.now.at) continue;
    if (isDraft(entry) || isWary(item, corpus) || ADVERT.test(`${item.title} ${item.text}`))
      continue;
    const has = (found: { has(term: string): boolean }, term: string) =>
      found.has(term) || [...(group(term) ?? [])].some((other) => found.has(other));
    // A name has to be of the sender or in the message.
    if (![...names].every((name) => title.has(name) || side.has(name) || entry.body.has(name)))
      continue;
    const card = cardOf(entry, corpus);
    const about = (term: string) => has(title, term) || has(side, term) || card.has(term);
    const sentences = linesOf(entry)
      .join(" ")
      .split(/(?<=[.!?])\s+/u);
    sentences.forEach((sentence, at) => {
      const used = wordings.filter(({ says }) => says.test(sentence));
      const things = thingsWith(used);
      if (UNSURE.test(sentence) || !things.every((term) => about(term) || has(entry.body, term)))
        return;
      // Without another wording, a thing has to go by another name, or nothing here is new.
      if (!used.length && (!things.some(group) || things.length + names.size < 2)) return;
      if (!things.length && !names.size) return;
      const next = sentences[at + 1];
      const said =
        sentence.length < 60 && next && !UNSURE.test(next) ? `${sentence} ${next}` : sentence;
      // "It should be with you on Thursday" needs the sentence that says what comes.
      const led = things.length > 0 && !things.some((term) => has(new Set(stems(said)), term));
      const shown = led && at > 0 ? `${sentences[at - 1]} ${said}` : said;
      // "On New Year's Eve" is not answered by who is coming on Boxing Day.
      if (period) {
        if (!isOfTime(entry, shown, period, corpus)) return;
      }
      if (asksWhen && !MOMENT.test(shown)) return;
      if (asksPrice && !/\d|\bhalf\b/u.test(shown)) return;
      if (asksWhy && shown.length < 30) return;
      const own = new Set(stems(shown));
      const near = things.filter((term) => has(own, term)).length;
      // The thing that is asked about stands with what is said, or is what the message is about.
      if (
        things.length &&
        !near &&
        !things.some(
          (term) => has(title, term) || has(side, term) || cardOf(entry, corpus).has(term),
        )
      )
        return;
      /** Whether a sentence tells of something that the question does not ask about. */
      const isOfAnother = (part: string) => {
        const told = SUBJECT.exec(part);
        const subject = new Set(stems(told?.[1] ?? told?.[2] ?? ""));
        return !!told && !asked.some((term) => has(subject, term));
      };
      const isOfThem = [...names].every((name) => own.has(name)) || !isOfAnother(sentence);
      // "Got a plumber coming. Cinema was £30" has no price of a plumber.
      const priced =
        !asksPrice ||
        !shown
          .split(/(?<=[.!?])\s+/u)
          .some((part) => /\d|\bhalf\b/u.test(part) && isOfAnother(part));
      hits.push({ entry, text: shown, score: near + used.length * 1.5, sure: isOfThem && priced });
    });
  }
  if (!hits.length) return undefined;
  hits.sort((a, b) => b.score - a.score || (b.entry.date?.at ?? 0) - (a.entry.date?.at ?? 0));
  const [best] = hits;
  if (!best) return undefined;
  const { item, date } = best.entry;
  const author = corpus.isOwner(item.from) ? "You" : clean(item.from ?? "Someone", 80);
  const place = item.kind === "email" ? ` in ${quote(titleOf(item), 100)}` : "";
  const when = date ? ` ${onDay(date.day, corpus.calendar.today)}` : "";
  // "Ben failed his test", from Sam, is not how Sam's went.
  const caution = best.sure ? "" : "Nothing in your pod says so directly. The closest I found: ";
  return result(
    "excerpt",
    ended(`${caution}${author} wrote${place}${when}: ${quote(best.text, 320)}`),
    [best.entry],
    `What a message says about ${quote(fold(full).replace(/[?.! ]+$/u, ""), 80)}`,
  );
}
