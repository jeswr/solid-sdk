// AUTHORED-BY Claude Opus 5.6
/** What a question asks for, read from its words alone. */
import type { Corpus, Mention } from "./corpus.js";
import type { PodItemKind } from "./items.js";
import { type Period, readPeriod } from "./period.js";
import { fold, isStop, normalise, stem, words } from "./words.js";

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
  [
    /\bphotos?\b|\balbums?\b|\bpictures?\b/u,
    kind(["media"], "photo or album", "photos and albums"),
  ],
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
  /** Spelling that was put right to match a word in the pod. */
  readonly corrected: readonly (readonly [from: string, to: string])[];
}

const PAST =
  /\b(?:did|was|were|had|went|ago|yesterday|spent|bought|paid|said|wrote|finished|completed|flew|happened|stayed|visited|last time)\b|\b(?:when|where) (?:have|has) (?:i|we)\b/u;

export function read(question: string, corpus: Corpus): Reading {
  const full = normalise(question);
  const past = PAST.test(full) && !/\bhad better\b/u.test(full);
  const { period, rest } = readPeriod(full, corpus.calendar, past);
  const mentions = corpus.mentions(question);
  const found = KIND_WORDS.flatMap(([pattern, word]) => {
    const at = pattern.exec(rest);
    return at ? [{ at: at.index, word, text: at[0] }] : [];
  }).sort((a, b) => a.at - b.at)[0];
  const kindStems = new Set(found ? words(found.text).map(stem) : []);
  const names = new Set(mentions.flatMap(({ stems }) => stems));
  const corrected: [string, string][] = [];
  const terms: string[] = [];
  const said: { word: string; term: string }[] = [];
  // As it was typed, so that "Ghent" does not become "ghent".
  const spelled = (word: string) =>
    [...question.matchAll(/[\p{L}\p{M}\p{N}'’-]+/gu)]
      .map(([typed]) => typed.replace(/['’]s?$/u, ""))
      .find((typed) => words(fold(typed)).join("") === word) ?? word;
  const kindName = found?.word.term;
  if (found && kindName) said.push({ word: found.text, term: kindName });
  // "How many days" says what to count in, not what about.
  const subject = rest.replace(/\bhow many (?:days|weeks|months|nights|hours|sleeps)\b/gu, " ");
  // "Where did I plant the sunflowers?": a note may use another verb, so an unknown one is left out.
  const verb = /\b(?:did|do|have|can|should) (?:i|we) ([a-z]+)\b/u.exec(subject)?.[1];
  for (const word of words(subject)) {
    if (isStop(word)) continue;
    let term = stem(word);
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
    if (!corpus.knows(term) && word.length > 4) {
      const near = nearest(term, corpus);
      // Someone else with a similar name is not a slip of the keyboard.
      if (
        near &&
        !(name && corpus.people.some(({ tokens }) => tokens.some((t) => stem(t) === near)))
      ) {
        corrected.push([word, near]);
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
    mentions,
    ...(found ? { kind: found.word } : {}),
    terms,
    subject: [...new Set([...terms, ...names])],
    said,
    corrected,
  };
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
