// AUTHORED-BY Claude Opus 5.6 (sst-ans.322)
/**
 * What a register, or anyone else in a chain, has signed about a subject, and what a later answer
 * does to the ones before it (TA-7). Order of signing decides, never order of arrival. Each kind of
 * claim is judged on its own, so an answer about one says nothing about another (TA-3).
 */
import { instantAtOrBefore, instantNanoseconds } from "../core/schema.js";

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

/** The rule: an answer ends the use of a key it does not list, in answers signed no later than it. */
const ends = ({ issuedAt, keys }: Pick<SignedAnswer, "issuedAt" | "keys">, used: AnswerInUse) =>
  instantAtOrBefore(used.issuedAt, issuedAt) && !keys?.includes(used.key);

/**
 * What is left of a chain once `gone` names the claims that each link lost. A link carries the
 * claims in its `claims`: those accepted through it. Each of them needs the link, so a claim that
 * one link loses is over in every link. A claim that a link does not carry never needed it, so it
 * stays when that link has nothing left. Undefined once no link has a claim left.
 */
function leftOf(
  backing: readonly AnswerInUse[],
  gone: (used: AnswerInUse) => readonly string[],
): readonly AnswerInUse[] | undefined {
  const over = backing.flatMap(gone);
  if (!over.length) return backing;
  const left = backing.flatMap((used) => {
    const claims = used.claims.filter((claim) => !over.includes(claim));
    return claims.length ? [{ ...used, claims }] : [];
  });
  return left.length ? left : undefined;
}

/**
 * Up to where a memory may have forgotten answers: those signed before this time, and those signed
 * at it whose scope is not after this one.
 */
export interface Cutoff extends Pick<SignedAnswer, "name" | "issuedAt"> {
  readonly claim: string;
}

const scopeOf = (name: string, claim: string) => JSON.stringify([name, claim]);
const instant = (value: string): bigint => {
  const at = instantNanoseconds(value);
  if (at === undefined) throw new TypeError("A signed answer needs an instant");
  return at;
};
/** The place of an answer in the one order of forgetting: by signed time and then by scope. */
interface Place {
  readonly at: bigint;
  readonly scope: string;
}
const placeOf = ({ name, claim, issuedAt }: Cutoff): Place => ({
  at: instant(issuedAt),
  scope: scopeOf(name, claim),
});
const upTo = ({ at, scope }: Place, cutoff: Place) =>
  at < cutoff.at || (at === cutoff.at && scope <= cutoff.scope);

/**
 * What is left of a chain in use once `answers` are known: each ends the claims both cover. With
 * `forgotten`, a claim also ends when the answer behind it may be forgotten.
 */
export function stillBacked(
  backing: readonly AnswerInUse[],
  answers: readonly SignedAnswer[],
  forgotten?: Cutoff,
) {
  const cutoff = forgotten && placeOf(forgotten);
  return leftOf(backing, (used) => {
    const ending = answers.filter((answer) => answer.name === used.name && ends(answer, used));
    return used.claims.filter(
      (claim) =>
        ending.some(({ claims }) => claims.includes(claim)) ||
        (cutoff && upTo(placeOf({ ...used, claim }), cutoff)),
    );
  });
}

/** One answer in a scope: the keys that it and every later answer there list. */
interface Said extends Pick<SignedAnswer, "issuedAt" | "keys"> {
  readonly at: bigint;
}
/** One issuer's word on one subject, purpose and claim: its answers, the last one first. */
interface Scope {
  readonly name: string;
  readonly claim: string;
  readonly said: readonly Said[];
}

/** Put one more answer among those of a scope. Any order of adding them gives the same result. */
function merge(prior: readonly Said[], said: Said): Said[] {
  const merged: Said[] = [];
  for (const next of [...prior, said].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))) {
    const last = merged.at(-1);
    const { at, issuedAt } = next;
    const keys = last
      ? last.keys && next.keys && last.keys.filter((key) => next.keys?.includes(key))
      : next.keys;
    if (last && last.at === at) merged.pop();
    // An answer that ends no more than a later one does is not needed.
    else if (last && (!last.keys?.length || keys?.length === last.keys.length)) continue;
    merged.push({ at, issuedAt, ...(keys && { keys }) });
  }
  return merged;
}

/**
 * The signed answers seen. Neither the order in which they were added nor the limit makes an ended
 * key usable again: over the limit the scope whose last answer is the oldest is forgotten, and from
 * then on nothing signed up to that point may be used from memory.
 */
export class SignedAnswers {
  readonly #scopes = new Map<string, Scope>();
  /** The last scope forgotten, with the time of its last answer. */
  #floor: (Place & { readonly cutoff: Cutoff }) | undefined;

  /**
   * `limit` counts scopes, not answers. The history of one scope can grow with the number of keys
   * in its last answer: at most one entry for each, and one more.
   */
  constructor(private readonly limit = 10_000) {}

  /** Whatever rests on an answer up to here must be looked up again. */
  get forgotten(): Cutoff | undefined {
    return this.#floor?.cutoff;
  }

  add({ name, claims, issuedAt, keys }: SignedAnswer): void {
    const said: Said = { at: instant(issuedAt), issuedAt, ...(keys && { keys: [...keys] }) };
    for (const claim of claims) {
      const scope = scopeOf(name, claim);
      if (this.#forgotten(said.at, scope)) continue;
      const prior = this.#scopes.get(scope)?.said ?? [];
      this.#scopes.set(scope, { name, claim, said: merge(prior, said) });
      if (this.#scopes.size > this.limit) this.#forgetOldest();
    }
  }

  /** The oldest by signed time and then by name, so the order of arrival does not matter. */
  #forgetOldest(): void {
    let oldest: (Place & { readonly cutoff: Cutoff }) | undefined;
    for (const [scope, { name, claim, said }] of this.#scopes) {
      const { at, issuedAt } = said[0] as Said;
      if (!oldest || upTo({ at, scope }, oldest))
        oldest = { at, scope, cutoff: { name, claim, issuedAt } };
    }
    if (!oldest) return;
    this.#scopes.delete(oldest.scope);
    this.#floor = oldest;
  }

  #forgotten(at: bigint, scope: string): boolean {
    return !!this.#floor && upTo({ at, scope }, this.#floor);
  }

  /** Whether an answer in this scope may have been forgotten, with none known now. */
  mayHaveForgotten(name: string, claim: string): boolean {
    return !!this.#floor && !this.#scopes.has(scopeOf(name, claim));
  }

  /**
   * The claims for which an answer in memory ends what rests on `used`. An answer from the time
   * that is no longer remembered in full does not count: it may be here in one order of arrival and
   * forgotten in another. So this decides only on an answer just looked up; `left` is for the rest.
   */
  ends(used: AnswerInUse): readonly string[] {
    return used.claims.filter((claim) => {
      const scope = scopeOf(used.name, claim);
      return this.#scopes
        .get(scope)
        ?.said.some((said) => !this.#forgotten(said.at, scope) && ends(said, used));
    });
  }

  /** What is left of a chain to use from memory: nothing that was ended or may be forgotten. */
  left(backing: readonly AnswerInUse[]): readonly AnswerInUse[] | undefined {
    return leftOf(backing, (used) => {
      const ended = this.ends(used);
      const at = instant(used.issuedAt);
      return used.claims.filter(
        (claim) => ended.includes(claim) || this.#forgotten(at, scopeOf(used.name, claim)),
      );
    });
  }

  /**
   * What was signed last about this claim. Of several answers signed at that time, a withdrawal
   * wins, and otherwise only a key that every one of them lists is listed.
   */
  latest(name: string, claim: string): Pick<SignedAnswer, "issuedAt" | "keys"> | undefined {
    const last = this.#scopes.get(scopeOf(name, claim))?.said[0];
    return last && { issuedAt: last.issuedAt, ...(last.keys && { keys: last.keys }) };
  }
}
