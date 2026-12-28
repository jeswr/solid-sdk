// AUTHORED-BY Claude Opus 5.6
/**
 * Which words of a question an answer took into account. Every answerer marks the words that it
 * applied; what is left over at the end was not checked, and the answer has to say so.
 */
import type { Corpus, Entry } from "./corpus.js";
import type { PodAnswer } from "./items.js";
import type { Reading } from "./reading.js";
import { isFiller, reverses, type Token } from "./words.js";

export class Claims {
  readonly #claimed = new Set<Token>();
  readonly #open = new Set<Token>();
  readonly #reading: Reading;
  readonly #days: readonly (readonly [start: number, end: number])[];
  /** `days` are the parts of the question that its period was made from: "before the launch". */
  constructor(reading: Reading, days = reading.taken) {
    this.#reading = reading;
    this.#days = days;
  }
  #range(start: number, end: number, into = this.#claimed) {
    for (const token of this.#reading.tokens)
      if (token.start >= start && token.end <= end) into.add(token);
  }
  /** These words ask what the answer doesn't say, even those that say little elsewhere: "ok". */
  leaves(pattern: RegExp): void {
    for (const match of this.#reading.full.matchAll(pattern))
      this.#range(match.index, match.index + match[0].length, this.#open);
  }
  /** Whether the question says this. If it does, those words are understood. */
  says(pattern: RegExp): boolean {
    let found = false;
    for (const match of this.#reading.full.matchAll(pattern)) {
      found = true;
      this.#range(match.index, match.index + match[0].length);
    }
    return found;
  }
  /** These words of the subject were looked for. */
  terms(terms: Iterable<string>): void {
    const wanted = new Set(terms);
    for (const token of this.#reading.tokens)
      if (wanted.has(this.#reading.termOf(token))) this.#claimed.add(token);
  }
  /** The question was matched from its first word to its last, so none of them is left over. */
  all(): void {
    this.#range(0, Number.POSITIVE_INFINITY);
  }
  /** The answer is limited to the period that the question names. */
  period(): void {
    for (const [start, end] of this.#days) this.#range(start, end);
  }

  /** The words that this answer did not apply, together where they stand together. */
  left(answer: PodAnswer, corpus: Corpus): string[] {
    const { reading, sources } = { reading: this.#reading, sources: answer.sources };
    const entries = sources.flatMap((item) => corpus.entryOf(item) ?? []);
    const [first] = entries;
    const has = (entry: Entry | undefined, term: string) =>
      !!entry && (entry.title.has(term) || entry.side.has(term) || entry.body.has(term));
    const names = new Set(reading.mentions.flatMap(({ stems }) => stems));
    const said = new Set(corpus.stemsOf(answer.text));
    const known = (token: Token): boolean => {
      if (this.#open.has(token)) return false;
      if (this.#claimed.has(token)) return true;
      if (reverses(token.word)) return false;
      // The closest text is a quotation: it claims nothing about the words that are not in it.
      if (answer.kind === "excerpt" || (isFiller(token.word) && !token.joined)) return true;
      const term = reading.termOf(token);
      if (reading.kindStems.has(term))
        return (
          !first ||
          has(first, term) ||
          !!reading.kind?.kinds.some((kind) => kind === first.item.kind)
        );
      if (names.has(term) && entries.some((entry) => has(entry, term))) return true;
      return first ? has(first, term) : said.has(term);
    };
    const { tokens } = reading;
    const spans: Token[][] = [];
    let open: Token[] | undefined;
    tokens.forEach((token, at) => {
      if (!known(token)) {
        if (open) open.push(token);
        else {
          const before = tokens[at - 1];
          const phrase =
            before &&
            (token.joined || /^(?:on|in|at|per)$/u.test(before.word)) &&
            token.word !== "not";
          open = phrase ? [before, token] : [token];
          spans.push(open);
        }
      } else open = undefined;
    });
    return [
      ...new Set(spans.map((span) => span.map(({ word }) => reading.spelled(word)).join(" "))),
    ];
  }
}
