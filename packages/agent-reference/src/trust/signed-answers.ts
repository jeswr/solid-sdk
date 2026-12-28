// AUTHORED-BY Claude Opus 5.6 (sst-ans.322)
/**
 * What a register, or anyone else in a chain, has signed about a subject, and what a later answer
 * does to the ones before it (TA-7). Order of signing decides, never order of arrival. Each kind of
 * claim is judged on its own, so an answer about one says nothing about another (TA-3).
 */
import { instantAtOrBefore, instantBefore } from "../core/schema.js";

/** One issuer's signed answer about one subject. */
export interface SignedAnswer {
  /** Who said it, about whom, and for which purpose. Opaque here. */
  readonly name: string;
  /** The kinds of claim it covers, within what its issuer may answer for. */
  readonly claims: readonly string[];
  readonly issuedAt: string;
  /** The keys it lists. An answer that suspends or withdraws the subject has none. */
  readonly keys?: readonly string[];
}

/** An answer that something accepted rests on, and the listed key it was relied on for. */
export interface AnswerInUse {
  readonly name: string;
  readonly claims: readonly string[];
  readonly issuedAt: string;
  readonly key: string;
}

type Said = Pick<SignedAnswer, "issuedAt" | "keys">;

/** The rule: an answer ends the use of a key it does not list, in answers signed no later than it. */
const ends = ({ issuedAt, keys }: Said, used: AnswerInUse) =>
  instantAtOrBefore(used.issuedAt, issuedAt) && !keys?.includes(used.key);

/** The claims for which `answer` ends what rests on `used`: only those that both cover. */
export function endsAnswer(answer: SignedAnswer, used: AnswerInUse): readonly string[] {
  if (answer.name !== used.name || !ends(answer, used)) return [];
  return used.claims.filter((claim) => answer.claims.includes(claim));
}

/**
 * What is left of a chain in use once `answers` are known. A claim that one of them ends is over
 * for the whole chain. Undefined once no claim is left, so nothing may rest on the chain any more.
 */
export function stillBacked(
  backing: readonly AnswerInUse[],
  answers: readonly SignedAnswer[],
): readonly AnswerInUse[] | undefined {
  const over = backing.flatMap((used) => answers.flatMap((answer) => endsAnswer(answer, used)));
  if (!over.length) return backing;
  const left = backing.map((used) => ({
    ...used,
    claims: used.claims.filter((claim) => !over.includes(claim)),
  }));
  return left.every(({ claims }) => claims.length) ? left : undefined;
}

/** Whether `later` makes `earlier` redundant: it ends at least whatever `earlier` ends. */
const covers = (later: Said, earlier: Said) =>
  instantAtOrBefore(earlier.issuedAt, later.issuedAt) &&
  (!later.keys || (!!earlier.keys && later.keys.every((key) => earlier.keys?.includes(key))));

const scopeOf = (name: string, claim: string) => JSON.stringify([name, claim]);

/** The signed answers seen, by name and claim. The order in which they were added has no effect. */
export class SignedAnswers {
  readonly #seen = new Map<string, readonly Said[]>();

  /** `limit` bounds the scopes kept. One that was ever withdrawn is not dropped for it. */
  constructor(private readonly limit = 10_000) {}

  add({ name, claims, issuedAt, keys }: SignedAnswer): void {
    const said: Said = { issuedAt, ...(keys && { keys: [...keys] }) };
    for (const claim of claims) this.#add(scopeOf(name, claim), said);
  }

  #add(scope: string, said: Said): void {
    const seen = this.#seen.get(scope) ?? [];
    if (seen.some((prior) => covers(prior, said))) return;
    this.#seen.delete(scope);
    this.#seen.set(scope, [...seen.filter((prior) => !covers(said, prior)), said]);
    if (this.#seen.size <= this.limit) return;
    for (const [other, answers] of this.#seen)
      if (answers.every(({ keys }) => keys)) {
        this.#seen.delete(other);
        return;
      }
  }

  /** The claims for which a seen answer ends what rests on `used`. */
  ends(used: AnswerInUse): readonly string[] {
    return used.claims.filter((claim) =>
      this.#seen.get(scopeOf(used.name, claim))?.some((said) => ends(said, used)),
    );
  }

  /**
   * What was signed last about this claim. Of several answers signed at that time, a withdrawal
   * wins, and otherwise only a key that every one of them lists is listed.
   */
  latest(name: string, claim: string): Said | undefined {
    return this.#seen.get(scopeOf(name, claim))?.reduce((last, said) => {
      if (instantBefore(last.issuedAt, said.issuedAt)) return said;
      if (instantBefore(said.issuedAt, last.issuedAt)) return last;
      const { issuedAt, keys } = last;
      if (!keys || !said.keys) return { issuedAt };
      return { issuedAt, keys: keys.filter((key) => said.keys?.includes(key)) };
    });
  }
}
