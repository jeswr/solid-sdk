// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The trust roots of one principal at work (document 21): look up, remember, and use again within
 * the limits. Each principal gets a resolver of its own, so nothing is shared between two (TA-1).
 */
import type { Iri } from "../../core/types.js";
import { type TrustPolicy, vetoOf } from "../material.js";
import { SignedAnswers } from "../signed-answers.js";
import { namesOf, RootCache, type Usable } from "./cache.js";
import type { Continuity } from "./continuity.js";
import type { Dereferencer } from "./dereference.js";
import type { RootStoreData } from "./entry.js";
import { type Found, judged, lookUp } from "./lookup.js";
import type { RootQuestion, RootResolution } from "./question.js";
import { type DomainRules, ROOT_PROFILE, type RootProfile } from "./settings.js";

/** What the principal and the domain profile say now. It is read on every use. */
export interface RootSettings {
  readonly store: RootStoreData;
  readonly policy: TrustPolicy;
  readonly continuity: Continuity;
  readonly domain?: DomainRules;
}
export interface RootResolverOptions {
  readonly principal: Iri;
  readonly settings: () => RootSettings;
  readonly dereferencer: Dereferencer;
  readonly now: () => string;
  readonly profile?: RootProfile;
}

export class RootResolver {
  readonly #cache = new RootCache();
  readonly #answers = new SignedAnswers();
  readonly #profile: RootProfile;
  constructor(private readonly options: RootResolverOptions) {
    this.#profile = options.profile ?? ROOT_PROFILE;
  }

  #current() {
    const settings = this.options.settings();
    const { principal } = this.options;
    if (settings.store.principal !== principal)
      throw new Error("these trust roots belong to another principal");
    const unsupported = settings.store.roots.find(({ root }) => !root.startsWith("https:"));
    // A root that this profile cannot sign in would look like an outage, or like no root at all.
    if (unsupported)
      throw new Error("this configuration accepts trust roots at https addresses only");
    return settings;
  }

  async resolve(question: RootQuestion): Promise<RootResolution> {
    const started = this.#current();
    const at = this.options.now();
    const refused = this.#vetoed(question, started.policy, at);
    if (refused) return refused;
    const profile = this.#profile;
    const names = this.#names(question, started);
    const held = this.#cache.get(names, at, this.#answers);
    if (held?.fresh && !question.askAgain) return this.#again(held, question, at);

    const pending = this.#cache.begin(names);
    let found: Found;
    try {
      found = await lookUp(question, {
        roots: started.store.roots,
        policy: started.policy,
        profile,
        dereference: this.options.dereferencer.begin(question.identifier),
        at,
        answers: this.#answers,
      });
      for (const answer of found.news) this.#answers.add(answer);
      const { authority, identity } = found.resolution;
      if (refuses(authority.reason)) this.#cache.forget("authority", names);
      if (refuses(identity?.reason)) this.#cache.forget("identity", names);
      this.#cache.put(pending, found, at, profile);
    } finally {
      this.#cache.end(pending);
    }

    const settings = this.#current();
    const now = this.options.now();
    // The principal may have changed their mind while the lookup ran.
    const changed = this.#vetoed(question, settings.policy, now);
    if (changed) return changed;
    if (this.#names(question, settings).entry !== names.entry) return overtaken(found.resolution);
    const kept = this.#cache.get(names, now, this.#answers);
    if (found.resolution.verdict === "pass" && kept?.found !== found)
      return overtaken(found.resolution);
    if (kept && found.notMade) {
      const limited = found.notMade === "limited";
      // TA-19: a limit never stops the use of a key that is already held. TA-8: an outage does,
      // unless the domain profile says otherwise. No other route may stand in for the one down.
      const root = kept.found.resolution.authority.root?.id;
      if (
        (!found.downRoot || found.downRoot === root) &&
        (limited || settings.domain?.reuseInOutage)
      )
        return this.#again(kept, question, now, found.notMade);
    }
    return this.#judge(found, question, now, settings);
  }

  async #again(
    { found, verifiedAt, until }: Usable,
    question: RootQuestion,
    at: string,
    lookup?: "limited" | "down",
  ): Promise<RootResolution> {
    const settings = this.#current();
    const judgement = await this.#judge(found, question, at, settings);
    return {
      ...judgement,
      checkedAt: at,
      expires: until,
      reused: { verifiedAt, ...(lookup && { lookup }) },
    };
  }

  #judge(found: Found, question: RootQuestion, at: string, settings: RootSettings) {
    return judged(found, question, settings.continuity, settings.domain ?? {}, {
      policy: settings.policy,
      profile: this.#profile,
      at,
    });
  }

  #names(question: RootQuestion, { store, policy }: RootSettings) {
    const { principal } = this.options;
    return namesOf({ principal, profile: this.#profile, roots: store.roots, policy }, question);
  }

  #vetoed(
    { party, identifier, kid }: RootQuestion,
    policy: TrustPolicy,
    at: string,
  ): RootResolution | undefined {
    if (!vetoOf(policy, { parties: [party, identifier], kid }, at)) return undefined;
    return {
      verdict: "fail",
      reason: "prohibited",
      authority: { verdict: "fail", reason: "prohibited", path: [] },
      checkedAt: at,
    };
  }
}

/** What an authenticated answer can say against a party or a key. */
const refuses = (reason: RootResolution["reason"]) =>
  reason === "source-not-authoritative" ||
  reason === "status-withdrawn" ||
  reason === "source-unknown" ||
  reason === "unknown-key" ||
  reason === "sender-key-mismatch";

/** Something changed while the lookup ran, so its answer is not one for now. */
const overtaken = ({ authority, checkedAt }: RootResolution): RootResolution => ({
  verdict: "indeterminate",
  reason: "lookup-failed",
  authority,
  checkedAt,
});
