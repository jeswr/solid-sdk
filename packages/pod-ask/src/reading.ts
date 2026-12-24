// AUTHORED-BY Claude Opus 5.6
/** What a question asks for, read from its words alone. */

import { MONTHS } from "./calendar.js";
import type { Corpus, Mention } from "./corpus.js";
import type { PodItemKind } from "./items.js";
import { type Period, readPeriod } from "./period.js";
import { fold, isStop, normalise, stem, stemmed, type Token, tokensOf, words } from "./words.js";

export interface KindWord {
  readonly kinds: readonly PodItemKind[];
  readonly one: string;
  readonly many: string;
  /** The word also has to be true of the item: a flight is one kind of booking. */
  readonly term?: string;
}
const kind = (kinds: PodItemKind[], one: string, many = `${one}s`, term?: string): KindWord => ({
  kinds,
  one,
  many,
  ...(term ? { term } : {}),
});
const KIND_WORDS: readonly (readonly [RegExp, KindWord])[] = [
  [/\b(?:tasks?|todos?|chores?|deadlines?)\b/u, kind(["task"], "task")],
  [/\b(?:meetings?|appointments?)\b/u, kind(["event"], "event")],
  [/\b(?:calendar )?events?\b/u, kind(["event"], "event")],
  [/\bemails?\b|\bmails?\b/u, kind(["email"], "email")],
  [/\bmessages?\b|\btexts\b|\bchats?\b/u, kind(["chat", "email"], "message")],
  [/\bnotes?\b/u, kind(["note"], "note")],
  [/\bspreadsheets?\b|\bsheets?\b/u, kind(["sheet"], "spreadsheet")],
  [/\bpresentations?\b|\bslide ?decks?\b|\bdecks?\b/u, kind(["slides"], "presentation")],
  [/\bdocuments?\b|\bdocs?\b/u, kind(["document"], "document")],
  [
    /\bjournal(?: entr(?:y|ies))?\b|\bdiary(?: entr(?:y|ies))?\b/u,
    kind(["journal"], "journal entry", "journal entries"),
  ],
  [/\brecipes?\b/u, kind(["recipe"], "recipe")],
  [/\bbookmarks?\b|\bsaved (?:links?|pages?)\b/u, kind(["bookmark"], "bookmark")],
  [/\bcontacts?\b/u, kind(["contact"], "contact")],
  [/\bflights?\b/u, kind(["booking", "event"], "flight", "flights", "flight")],
  [/\btrains?\b/u, kind(["booking", "event"], "train", "trains", "train")],
  [/\bhotels?\b/u, kind(["booking"], "stay", "stays", "stay")],
  [/\bbookings?\b|\breservations?\b/u, kind(["booking"], "booking")],
  [/\btrips?\b|\bholidays?\b|\bvacations?\b/u, kind(["trip"], "trip")],
  [/\bpurchases?\b|\btransactions?\b|\bpayments?\b/u, kind(["transaction"], "payment")],
  [/\bplaces?\b/u, kind(["place"], "place")],
  [/\b(?:photo )?albums?\b/u, kind(["media"], "album", "albums", "album")],
  [/\bphotos?\b|\bpictures?\b/u, kind(["media"], "photo", "photos", "photo")],
  [/\bvideos?\b/u, kind(["media"], "video", "videos", "video")],
  [/\bsongs?\b/u, kind(["media"], "song", "songs", "song")],
  [/\bplaylists?\b/u, kind(["media"], "playlist", "playlists", "playlist")],
];

export interface Reading {
  /** The question in one spelling, without its time words. */
  readonly text: string;
  readonly full: string;
  readonly past: boolean;
  readonly period?: Period;
  readonly mentions: readonly Mention[];
  readonly kind?: KindWord;
  /** Stems of what is left: the subject, without names and kind words. */
  readonly terms: readonly string[];
  /** The subject with the names in it. */
  readonly subject: readonly string[];
  /** The subject as it was typed, for telling the person how the question was read. */
  readonly said: readonly { readonly word: string; readonly term: string }[];
  /** Every word of `full`, for telling which of them an answer took into account. */
  readonly tokens: readonly Token[];
  readonly termOf: (token: Token) => string;
  readonly spelled: (word: string) => string;
  /** The stems of the words that named the kind. */
  readonly kindStems: ReadonlySet<string>;
  /** The parts of `full` that the period was read from. */
  readonly taken: readonly (readonly [start: number, end: number])[];
  /** A date that no year has. */
  readonly impossible?: string;
  /** Spelling that was put right to match a word in the pod. */
  readonly corrected: readonly (readonly [from: string, to: string])[];
}

const PAST =
  /(?<!\b(?:have|has|need|needs) (?:got )?to be )\b(?:did|was|were|had|went|ago|yesterday|spent|bought|paid|said|wrote|finished|completed|flew|happened|stayed|visited|took|last time)\b|\bhow (?:long|many \w+)\b.*\bsince\b|\b(?:when|where) (?:have|has) (?:i|we)\b|\b(?:have|has) (?:i|we) (?:ever |already |just |not )*(?:been|gone|seen|met|stayed|visited|flown|taken|travelled|eaten|worked|earned)\b|\b(?:have|has) (?!.{0,40}\bto be\b)[\p{L}'’ -]{1,40} (?:sent|given|paid|lent|transferred)\b/u;
const SPENDING =
  /\b(?:spend|spending|spent|payments?|purchases?|expenses|outgoings|income|earn|earned|received|mood|feeling|salary|wages|average|weight|weigh|steps|sleep|slept|blood pressure|heart rate|pulse|workouts?)\b|\bhow much do i\b.*\b(?:each|every|a|per) (?:week|month)\b|\bhow much (?:\w+ )?have i (?:saved|put|moved|transferred)\b/u;
const COMING = /\b(?:next|will|going to|plan(?:ned|ning)?|coming|due|can|should|budget)\b/u;
/** "My last flight" is one that is over, but "the last train leaves at ten" is not. */
const LAST = /\b(?:last|previous|most recent)\b/u;
const PRESENT = /\b(?:is|are|does|do|will|next)\b/u;
const TIMED = new Set<PodItemKind>(["event", "booking", "trip"]);

/** People who are called after a month keep their name, unless the words around it say a date. */
function withoutNames(text: string, mentions: readonly Mention[]): string {
  let result = text;
  for (const name of new Set(mentions.flatMap(({ stems }) => stems))) {
    const month = MONTHS.find((word) => stem(word) === name);
    if (!month) continue;
    const dated = new RegExp(
      `\\b(?:in|during|for|since|before|after|until|by|this|next|last|of|\\d+(?:st|nd|rd|th)?) ${month}\\b|\\b${month} (?:the )?\\d`,
      "u",
    );
    if (!dated.test(text))
      result = result.replaceAll(new RegExp(`\\b${month}\\b`, "gu"), "~".repeat(month.length));
  }
  return result;
}

/** Words that some answer reads, whether or not the pod has them. */
const UNDERSTOOD = stemmed(
  "spend spending spent money price cost costs total average expensive cheap cheapest dearest highest lowest biggest largest smallest longest shortest earliest latest usual usually normal normally walking walked steps sleep sleeping slept weight earning earned salary income saved owing bought paying payment payments balance budget working ticked packed finished printed",
);
/** Words that steer how a question is read, so that a slip in one is put right before that. */
const STEERING =
  "today tomorrow yesterday tonight weekend monday tuesday wednesday thursday friday saturday sunday january february september october november december morning afternoon evening flight flights meeting meetings overdue account balance".split(
    " ",
  );
function steered(full: string, question: string, corpus: Corpus): [string, [string, string][]] {
  const slips: [string, string][] = [];
  for (const word of new Set(words(full))) {
    if (word.length < 4 || isStop(word) || STEERING.includes(word) || corpus.knows(stem(word)))
      continue;
    // A capital makes it a name.
    if (new RegExp(`\\S\\s+${word.charAt(0).toUpperCase()}${word.slice(1)}\\b`, "u").test(question))
      continue;
    const meant = STEERING.filter((right) => right[0] === word[0] && oneSlip(word, right));
    if (meant.length === 1) slips.push([word, meant[0] as string]);
  }
  return [
    slips.reduce(
      (text, [from, to]) => text.replaceAll(new RegExp(`\\b${from}\\b`, "gu"), to),
      full,
    ),
    slips,
  ];
}

export function read(question: string, corpus: Corpus): Reading {
  const all = corpus.mentions(question);
  const plain = normalise(question);
  const [full, slips] = steered(
    // "Is stand-up on tomorrow?", and not "Is Bob on tomorrow?" or "Is the party on tomorrow?".
    all.length
      ? plain
      : plain.replace(
          /^is (?!there\b|the\b|my\b|our\b|it\b)(.+?) on (?=(?:today|tomorrow|tonight)\W*$)/u,
          "is there $1 ",
        ),
    question,
    corpus,
  );
  const masked = withoutNames(full, all);
  const spokenPast = PAST.test(full) && !/\bhad better\b/u.test(full);
  // "My spending in October" is about the one that is over, though no verb says so.
  const looksBack =
    spokenPast || ((SPENDING.test(full) || /\bsince\b/u.test(full)) && !COMING.test(full));
  const { period, rest: left, taken, impossible } = readPeriod(masked, corpus.calendar, looksBack);
  // "In April" is the month, whoever else has that name.
  const mentions = all.filter(
    ({ stems }) =>
      !stems.every((name) =>
        tokensOf(full).some(
          ({ word, start, end }) =>
            stem(word) === name && taken.some(([from, to]) => start >= from && end <= to),
        ),
      ),
  );
  const rest = masked === full ? left : unmasked(left, full, masked);
  const found = KIND_WORDS.flatMap(([pattern, word]) => {
    const at = pattern.exec(rest);
    return at ? [{ at: at.index, word, text: at[0] }] : [];
  }).sort((a, b) => a.at - b.at)[0];
  const kindStems = new Set(found ? words(found.text).map(stem) : []);
  const past =
    spokenPast ||
    (LAST.test(rest) && !PRESENT.test(rest) && !!found?.word.kinds.some((name) => TIMED.has(name)));
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const corrected = slips;
  const respelled = new Map<string, string>();
  const terms: string[] = [];
  const said: { word: string; term: string }[] = [];
  // As it was typed, so that "Ghent" does not become "ghent".
  const spelled = (word: string) =>
    [...question.matchAll(/[\p{L}\p{M}\p{N}'’-]+/gu)]
      .map(([typed]) => typed.replace(/['’]s?$/u, ""))
      .find(
        (typed) =>
          words(fold(typed)).join("") === word || (word === "not" && /n['’]?t$/iu.test(typed)),
      ) ?? word;
  const kindName = found?.word.term;
  if (found) said.push({ word: found.text, term: kindName ?? stem(found.text) });
  // "How many days" says what to count in, not what about.
  const subject = rest.replace(
    /\bhow many (?:days|weeks|months|nights|hours|sleeps)\b|\b(?:per|each|every|a) (?:day|week|month|year)\b/gu,
    " ",
  );
  // "Where did I plant the sunflowers?": a note may use another verb, so an unknown one is left out.
  const verb = /\b(?:did|do|have|can|should) (?:i|we) ([a-z]+)\b/u.exec(subject)?.[1];
  for (const word of words(subject)) {
    if (isStop(word)) continue;
    let term = stem(word);
    // Pay goes by several names, and the pod may have only one of them.
    if (word === "wages" && !corpus.knows(term) && corpus.knows("salary")) {
      term = "salary";
      respelled.set(word, term);
    }
    if (word === verb && !corpus.knows(term) && words(subject).filter((w) => !isStop(w)).length > 1)
      continue;
    // A possessive or plural name: "Carols" for "Carol's".
    if (names.has(term)) {
      said.push({ word: spelled(word), term });
      continue;
    }
    if (kindStems.has(term)) continue;
    const capital = new RegExp(`\\S\\s+${word}\\b`, "iu").exec(question)?.[0];
    const name = capital !== undefined && /\s\p{Lu}\S*$/u.test(capital);
    if (
      !corpus.knows(term) &&
      word.length > 4 &&
      term.length > 3 &&
      // "Spend" is no slip for "send", nor is one part number for another.
      !UNDERSTOOD.has(term) &&
      !/\d/u.test(word)
    ) {
      // "Coffe" has lost its last letter: anything less like the word could be another word.
      const near = term.length > 4 ? nearest(term, corpus) : unended(word, corpus);
      // Someone else with a similar name is not a slip of the keyboard.
      if (
        near &&
        !(name && corpus.people.some(({ tokens }) => tokens.some((t) => stem(t) === near)))
      ) {
        corrected.push([word, near]);
        respelled.set(word, near);
        term = near;
      }
    }
    if (!terms.includes(term)) {
      terms.push(term);
      said.push({ word: spelled(word), term });
    }
  }
  if (found?.word.term && !terms.includes(found.word.term)) terms.unshift(found.word.term);
  return {
    text: rest,
    full,
    past,
    ...(period ? { period } : {}),
    ...(impossible ? { impossible } : {}),
    tokens: tokensOf(full),
    termOf: ({ word }) => respelled.get(word) ?? stem(word),
    spelled,
    kindStems,
    taken,
    mentions,
    ...(found ? { kind: found.word } : {}),
    terms,
    subject: [...new Set([...terms, ...names])],
    said,
    corrected,
  };
}

/** Puts the names back that were hidden from the reading of the date. */
function unmasked(rest: string, full: string, masked: string): string {
  let result = rest;
  for (const { 0: hidden, index } of masked.matchAll(/~+/gu))
    result = result.replace(hidden, full.slice(index, index + hidden.length));
  return result;
}

/** The one known word that a single slip of the keyboard away from this one, if there is just one. */
function nearest(term: string, corpus: Corpus): string | undefined {
  let found: string | undefined;
  for (const word of corpus.vocabulary) {
    if (word.length < 4 || word[0] !== term[0] || !oneSlip(term, word)) continue;
    if (found) return undefined;
    found = word;
  }
  return found;
}
function unended(word: string, corpus: Corpus): string | undefined {
  const found = [...corpus.vocabulary].filter((one) => one.slice(0, -1) === word);
  return found.length === 1 ? found[0] : undefined;
}
/** One letter added, missing, wrong or swapped with its neighbour. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  const restA = a.slice(start);
  const restB = b.slice(start);
  return (
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    restA.slice(1) === restB.slice(1) ||
    (restA.slice(2) === restB.slice(2) && restA[0] === restB[1] && restA[1] === restB[0])
  );
}
