// AUTHORED-BY Claude Opus 5.6 (sst-ans.322)
/**
 * What a register, or anyone else in a chain, has signed about a subject, and what a later answer
 * does to the ones before it (TA-7). Order of signing decides, never order of arrival.
 */
import { instantAtOrBefore, instantBefore } from "../core/schema.js";

/** One issuer's signed answer about one subject. */
export interface SignedAnswer {
  /** The scope: who said it, about whom, and for which purpose. Opaque here. */
  readonly name: string;
  readonly issuedAt: string;
  /** The keys it lists. An answer that suspends or withdraws the subject has none. */
  readonly keys?: readonly string[];
}

/** An answer that something accepted rests on, and the listed key it was relied on for. */
export interface AnswerInUse {
  readonly name: string;
  readonly issuedAt: string;
  readonly key: string;
}

/**
 * Whether `answer` ends what rests on `used`. It does so only within its own scope. A suspension
 * or withdrawal ends every answer signed no later than it. Any other answer ends the use of a key
 * that it no longer lists, in answers signed before it.
 */
export function endsAnswer(answer: SignedAnswer, used: AnswerInUse): boolean {
  if (answer.name !== used.name) return false;
  return answer.keys
    ? instantBefore(used.issuedAt, answer.issuedAt) && !answer.keys.includes(used.key)
    : instantAtOrBefore(used.issuedAt, answer.issuedAt);
}

/** Whether `later` makes `earlier` redundant: it ends at least whatever `earlier` ends. */
const covers = (later: SignedAnswer, earlier: SignedAnswer) =>
  later.name === earlier.name &&
  instantAtOrBefore(earlier.issuedAt, later.issuedAt) &&
  (!later.keys || (!!earlier.keys && later.keys.every((key) => earlier.keys?.includes(key))));

/** The signed answers seen, by scope. The order in which they were added has no effect. */
export class SignedAnswers {
  readonly #seen = new Map<string, readonly SignedAnswer[]>();

  /** `limit` bounds the scopes kept. One that was ever withdrawn is not dropped for it. */
  constructor(private readonly limit = 10_000) {}

  add({ name, issuedAt, keys }: SignedAnswer): void {
    const answer: SignedAnswer = { name, issuedAt, ...(keys && { keys: [...keys] }) };
    const seen = this.#seen.get(name) ?? [];
    if (seen.some((prior) => covers(prior, answer))) return;
    this.#seen.delete(name);
    this.#seen.set(name, [...seen.filter((prior) => !covers(answer, prior)), answer]);
    if (this.#seen.size <= this.limit) return;
    for (const [scope, answers] of this.#seen)
      if (answers.every(({ keys }) => keys)) {
        this.#seen.delete(scope);
        return;
      }
  }

  /** Whether a seen answer ends what rests on `used`. */
  ends(used: AnswerInUse): boolean {
    return !!this.#seen.get(used.name)?.some((answer) => endsAnswer(answer, used));
  }

  /** The seen answer for this scope that was signed last. */
  latest(name: string): SignedAnswer | undefined {
    return this.#seen.get(name)?.reduce((last, answer) => {
      if (instantBefore(last.issuedAt, answer.issuedAt)) return answer;
      return instantBefore(answer.issuedAt, last.issuedAt) || answer.keys ? last : answer;
    });
  }
}
