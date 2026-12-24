// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { compareContacts, compareText, mappedText, nameFields, type SearchField } from "./text";
import type { ContactSearchResult, HighlightRange, ListContact, ListOptions } from "./types";
import { ContactListError, context, type ListContext, text, validateContacts } from "./validation";

/** Below this a match is a guess: a name one letter away, or a number in another country. */
const SURE = 70;
/** Guesses are listed only when fewer contacts than this match for sure. */
const FEW = 3;

interface Match {
  score: number;
  /** How closely it matches the name, for contacts with the same scores. */
  close?: number;
  range: HighlightRange;
}

type Hit = Match & { close: number };

/** One insertion, deletion or substitution over Unicode code points; no transposition. */
function oneEdit(a: string, b: string): boolean {
  const left = Array.from(a);
  const right = Array.from(b);
  if (Math.abs(left.length - right.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (left.length >= right.length) i++;
    if (right.length >= left.length) j++;
  }
  return true;
}

type Mapped = ReturnType<typeof mappedText>;
/** What was folded for a contact is kept with it: people type one letter after another. */
const folded = new WeakMap<ListContact, Map<string, Mapped>>();
function mappedField(contact: ListContact, value: string, ctx: ListContext, digits = false) {
  let fields = folded.get(contact);
  if (!fields) {
    fields = new Map();
    folded.set(contact, fields);
  }
  const key = `${digits ? "#" : ""}${ctx.locale}\n${value}`;
  let mapped = fields.get(key);
  if (!mapped) {
    mapped = mappedText(value, ctx, digits);
    fields.set(key, mapped);
  }
  return mapped;
}

function rangeAt(field: SearchField, mapped: Mapped, start: number, length: number) {
  return {
    field: field.field,
    index: field.index,
    start: mapped.starts[start] as number,
    end: mapped.ends[start + length - 1] as number,
  };
}

/** Where `term` is in the field; with `words`, only where a word starts. */
function substring(
  contact: ListContact,
  field: SearchField,
  term: string,
  ctx: ListContext,
  score: number,
  words = false,
): Match[] {
  const mapped = mappedField(contact, field.value, ctx);
  let start = mapped.folded.indexOf(term);
  while (words && start > 0 && /[\p{L}\p{N}\p{M}]$/u.test(mapped.folded.slice(0, start)))
    start = mapped.folded.indexOf(term, start + 1);
  return start < 0 ? [] : [{ score, range: rangeAt(field, mapped, start, term.length) }];
}

interface PhoneTerm {
  digits: string;
  /** Any country's code may stand before these digits. */
  abroad?: true;
  /** Only the start of a number. */
  start?: true;
  score: number;
}
interface Term {
  text: string;
  phones: readonly PhoneTerm[];
}

/**
 * The ways a stored number can hold the digits that were typed. A number is stored with its
 * country's code, or as it was written, while people type it as they dial it: 07700 for +44 7700,
 * or 0044 7700. A leading 0 stands for the reader's own country; for another, it is a guess.
 */
function phoneTerms(digits: string, home: string | undefined): PhoneTerm[] {
  const terms: PhoneTerm[] = [{ digits, score: 300 }];
  const local = /^0([1-9][0-9]*)$/.exec(digits)?.[1];
  const international = /^00([1-9][0-9]*)$/.exec(digits)?.[1];
  if (international) terms.push({ digits: international, start: true, score: 300 });
  if (local) {
    if (home) terms.push({ digits: home + local, start: true, score: 300 });
    terms.push({ digits: local, abroad: true, start: true, score: home ? 40 : 300 });
  }
  const written = international ?? digits;
  if (home && written.startsWith(home) && written.length > home.length) {
    const national = written.slice(home.length).replace(/^0/, "");
    // "+44 (0)20" has a 0 that isn't stored, and a number kept as it was dialled has no code.
    terms.push({ digits: home + national, start: true, score: 300 });
    if (national) terms.push({ digits: `0${national}`, start: true, score: 300 });
  }
  return terms;
}

function phoneMatch(contact: ListContact, field: SearchField, term: PhoneTerm, ctx: ListContext) {
  const mapped = mappedField(contact, field.value, ctx, true);
  const start = mapped.folded.indexOf(term.digits, term.abroad ? 1 : 0);
  if (start < 0 || (term.start && start > (term.abroad ? 3 : 0))) return [];
  if (term.abroad && !field.value.startsWith("+")) return [];
  return [{ score: term.score, range: rangeAt(field, mapped, start, term.digits.length) }];
}

/** Fields the list doesn't show as a name, each with its score; only starts of words count. */
function* otherFields(contact: ListContact): Generator<[number, SearchField]> {
  if (contact.nickname !== undefined)
    yield [450, { field: "nickname", index: 0, value: contact.nickname }];
  for (const [index, value] of (contact.labels ?? []).entries())
    yield [150, { field: "labels", index, value }];
  for (const [index, value] of (contact.addresses ?? []).entries())
    yield [90, { field: "addresses", index, value }];
  for (const [index, value] of (contact.websites ?? []).entries())
    yield [85, { field: "websites", index, value }];
  if (contact.birthday !== undefined)
    yield [80, { field: "birthday", index: 0, value: contact.birthday }];
  if (contact.note !== undefined) yield [SURE, { field: "note", index: 0, value: contact.note }];
}

function matches(contact: ListContact, search: Term, ctx: ListContext): Hit | undefined {
  const term = search.text;
  const hits: Match[] = [];
  for (const field of nameFields(contact)) {
    const whole = mappedField(contact, field.value, ctx).folded.trim();
    for (const word of ctx.words.segment(field.value)) {
      if (!word.isWordLike) continue;
      const mapped = mappedField(contact, word.segment, ctx);
      const range = (length?: number) => ({
        field: field.field,
        index: 0,
        start: word.index,
        end:
          word.index +
          (length === undefined ? word.segment.length : (mapped.ends[length - 1] as number)),
      });
      if (mapped.folded.startsWith(term)) {
        hits.push({
          score: 500,
          // The whole name, then a whole word of it, then the start of it.
          close:
            (whole === term ? 4 : 0) +
            (mapped.folded === term ? 2 : 0) +
            (whole.startsWith(term) ? 1 : 0),
          range: range(term.length),
        });
      } else if (Array.from(term).length >= 3 && oneEdit(term, mapped.folded)) {
        hits.push({ score: 50, range: range() });
      }
    }
    hits.push(...substring(contact, field, term, ctx, 100));
  }
  for (const [index, value] of (contact.emails ?? []).entries()) {
    hits.push(...substring(contact, { field: "emails", index, value }, term, ctx, 400));
  }
  for (const [index, value] of (contact.phones ?? []).entries()) {
    for (const phone of search.phones)
      hits.push(...phoneMatch(contact, { field: "phones", index, value }, phone, ctx));
  }
  if (contact.organization !== undefined) {
    const field = { field: "organization", index: 0, value: contact.organization } as const;
    hits.push(...substring(contact, field, term, ctx, 200));
  }
  if (contact.jobTitle !== undefined) {
    const field = { field: "jobTitle", index: 0, value: contact.jobTitle } as const;
    hits.push(...substring(contact, field, term, ctx, 190, true));
  }
  // One Latin letter starts a word in nearly every note.
  if (term.length > 1 || !/^[\p{Script=Latin}0-9]$/u.test(term))
    for (const [score, field] of otherFields(contact))
      hits.push(...substring(contact, field, term, ctx, score, true));
  // Stable construction order selects the first field/array entry for equal tiers.
  const best = hits.sort((a, b) => b.score - a.score)[0];
  // Another field may hold the name closer to what was typed than the one that is highlighted.
  const same = hits.filter(({ score }) => score === best?.score);
  return best && { ...best, close: Math.max(...same.map(({ close = 0 }) => close)) };
}

function mergeRanges(ranges: HighlightRange[]): HighlightRange[] {
  ranges.sort((a, b) => compareText(a.field, b.field) || a.index - b.index || a.start - b.start);
  const result: HighlightRange[] = [];
  for (const range of ranges) {
    const previous = result[result.length - 1];
    if (
      previous &&
      previous.field === range.field &&
      previous.index === range.index &&
      previous.end >= range.start
    ) {
      result[result.length - 1] = { ...previous, end: Math.max(previous.end, range.end) };
    } else result.push(range);
  }
  return result;
}

function queryTerms(query: string, ctx: ListContext): Term[] {
  text(query, "invalid-query");
  if (query.length > 256) throw new ContactListError("invalid-query");
  const trimmed = query.trim();
  if (!trimmed) return [];
  // A number is one term however it is spaced, and while its bracket is still open.
  const number = (value: string) =>
    /^[+0-9 .()-]*[0-9][+0-9 .()-]*$/.test(value) ? value.replace(/[^0-9]/g, "") : undefined;
  const whole = number(trimmed);
  if (whole) return [{ text: whole, phones: phoneTerms(whole, ctx.callingCode) }];
  const terms = new Map<string, Term>();
  for (const word of trimmed.split(/\s+/u)) {
    const { folded } = mappedText(word, ctx);
    const digits = number(word);
    terms.set(folded, {
      text: folded,
      phones: digits ? phoneTerms(digits, ctx.callingCode) : [],
    });
  }
  if (terms.size > 16 || terms.has("")) throw new ContactListError("invalid-query");
  return [...terms.values()];
}

/**
 * AND search, strongest field per term, best match first. Guesses come last, and only when little
 * else matches. An empty query returns all contacts alphabetically.
 */
export function searchContacts(
  contacts: readonly ListContact[],
  query: string,
  options: ListOptions = {},
): ContactSearchResult[] {
  validateContacts(contacts);
  const ctx = context(options);
  const terms = queryTerms(query, ctx);
  const results: { result: ContactSearchResult; total: number; close: number }[] = [];
  for (const contact of contacts) {
    const hits: Hit[] = [];
    for (const term of terms) {
      const match = matches(contact, term, ctx);
      if (!match) break;
      hits.push(match);
    }
    if (hits.length !== terms.length) continue;
    const score = hits.length ? Math.min(...hits.map((hit) => hit.score)) : 0;
    results.push({
      result: { contact, score, highlights: mergeRanges(hits.map((hit) => hit.range)) },
      total: hits.reduce((sum, hit) => sum + hit.score, 0),
      close: hits.reduce((sum, hit) => sum + hit.close, 0),
    });
  }
  const sure = results.filter(({ result }) => result.score >= SURE);
  return (terms.length && sure.length >= FEW ? sure : results)
    .sort(
      (a, b) =>
        b.result.score - a.result.score ||
        b.total - a.total ||
        b.close - a.close ||
        compareContacts(a.result.contact, b.result.contact, ctx),
    )
    .map(({ result }) => result);
}
