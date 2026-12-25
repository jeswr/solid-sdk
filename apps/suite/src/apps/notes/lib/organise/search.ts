// AUTHORED-BY Codex GPT-6.1-Sol
import { tokenize } from "../../../../lib/search";
import type { LabelledNote } from "../labels";
import { rememberText } from "../model/text";
import { assertLabels, assertText, NotesError } from "../validation";

export interface SearchableNote extends LabelledNote {
  readonly title: string;
  /** Already projected plain text, never HTML or an editor document. */
  readonly body: string;
  /** Safe integer epoch milliseconds, matching the existing notes ordering contract. */
  readonly updatedAt: number;
}

export interface NoteSearchHit<T extends SearchableNote> {
  readonly note: T;
  readonly match: "phrase" | "prefix" | "token" | "part" | "close";
  /** Discrete relevance tier; repetition and field location do not alter the score. */
  readonly score: 5 | 4 | 3 | 2 | 1;
}

/** Kept by text: every key typed in the search box asks for the words of every note again. */
const terms = rememberText<readonly string[]>(
  (text) => tokenize(text).map((token) => token.term),
  8000,
);
const distinct = rememberText<readonly string[]>((text) => [...new Set(terms(text))], 8000);

/** Shorter words would match inside, or a slip away from, too many others. */
const PART = 3;
const SLIP = 5;

/** Whether `word`, or as much of it as was typed, is one slip away: a letter wrong, missing or extra, or two swapped. */
export function isClose(typed: string, word: string): boolean {
  if (typed.length < SLIP || word.length < typed.length - 1) return false;
  let start = 0;
  while (start < typed.length && typed[start] === word[start]) start += 1;
  const rest = typed.slice(start + 1);
  return (
    word.startsWith(rest, start + 1) ||
    word.startsWith(rest, start) ||
    word.startsWith(typed.slice(start), start + 1) ||
    (typed[start] === word[start + 1] &&
      typed[start + 1] === word[start] &&
      word.startsWith(typed.slice(start + 2), start + 2))
  );
}

/** Whether a word of a note answers a word looked for: by its start, or for longer ones anywhere. */
export const fits = (term: string, word: string) =>
  word.length < PART ? term.startsWith(word) : term.includes(word);

function sequence(field: readonly string[], query: readonly string[], prefix: boolean): boolean {
  return field.some((_, start) =>
    query.every((term, index) => {
      const word = field[start + index];
      return (
        word !== undefined &&
        (prefix && index === query.length - 1 ? word.startsWith(term) : word === term)
      );
    }),
  );
}

/**
 * Whole-word phrase > final-word prefix > all words, each the start of one in the note, in any
 * order across fields > words found inside others. With `close`, for a query that finds nothing,
 * words one slip of the finger away instead. A phrase cannot cross title/body/label boundaries. Unicode folding follows the
 * suite tokenizer. Equal tiers use recency descending, then stable input order. No pin boost
 * or location filter: the caller supplies the desired notes. Empty/wordless query = [].
 * All inputs are validated even for empty queries; the input array is never sorted.
 */
export function rankNotes<T extends SearchableNote>(
  notes: readonly T[],
  query: string,
  close = false,
): NoteSearchHit<T>[] {
  assertText(query);
  if (!Array.isArray(notes)) throw new NotesError("invalid-input", "Expected a note array");
  for (const note of notes) {
    if (note === null || typeof note !== "object" || !Number.isSafeInteger(note.updatedAt)) {
      throw new NotesError("invalid-input", "Invalid searchable note");
    }
    assertText(note.title);
    assertText(note.body);
    assertLabels(note.labels);
  }
  if (typeof Intl.Segmenter !== "function") {
    throw new NotesError("segmenter-unavailable", "Intl.Segmenter is required for notes search");
  }
  const words = terms(query);
  if (words.length === 0) return [];
  const hits: NoteSearchHit<T>[] = [];
  const every = (fields: readonly string[], answers: (term: string, word: string) => boolean) => {
    const known = fields.map(distinct);
    return words.every((word) => known.some((list) => list.some((term) => answers(term, word))));
  };
  for (const note of notes) {
    const texts = [note.title, note.body, ...note.labels];
    if (close) {
      if (every(texts, (term, word) => term.startsWith(word) || isClose(word, term)))
        hits.push({ note, match: "close", score: 1 });
      continue;
    }
    const fields = texts.map(terms);
    if (fields.some((field) => sequence(field, words, false))) {
      hits.push({ note, match: "phrase", score: 5 });
    } else if (fields.some((field) => sequence(field, words, true))) {
      hits.push({ note, match: "prefix", score: 4 });
    } else if (every(texts, (term, word) => term.startsWith(word))) {
      hits.push({ note, match: "token", score: 3 });
    } else if (every(texts, fits)) {
      hits.push({ note, match: "part", score: 2 });
    }
  }
  return hits.sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
}
