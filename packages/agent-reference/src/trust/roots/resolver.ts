// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The trust roots of one principal at work (document 21): look up, remember, and use again within
 * the limits. Each principal gets a resolver of its own, so nothing is shared between two (TA-1).
 */
import { digestBytes, digestOf } from "../../core/canonical.js";
import type { Iri } from "../../core/types.js";
import { assessSourceRules } from "../../mechanisms/trust.js";
import { type TrustPolicy, vetoOf } from "../material.js";
import { SignedAnswers } from "../signed-answers.js";
import { namesOf, RootCache, type Usable } from "./cache.js";
import { type Continuity, withVerified } from "./continuity.js";
import type { Dereferencer } from "./dereference.js";
import type { RootStoreData } from "./entry.js";
import { type Found, judged, lookUp } from "./lookup.js";
import type { RootQuestion, RootResolution } from "./question.js";
import { boundedProfile, type DomainRules, type RootProfile } from "./settings.js";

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
  #scope?: string;
  constructor(private readonly options: RootResolverOptions) {
    this.#profile = boundedProfile(options.profile);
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

  resolve(question: RootQuestion): Promise<RootResolution> {
    return this.#resolve(question, false);
  }

  /** Only the signature check may use the independently found method of a sender under review. */
  resolveForIntegrity(question: RootQuestion): Promise<RootResolution> {
    return this.#resolve(question, true);
  }

  async #resolve(question: RootQuestion, review: boolean): Promise<RootResolution> {
    question = structuredClone(question);
    const started = this.#current();
    const at = this.options.now();
    const names = this.#names(question, started, at);
    if (this.#scope !== names.scope) {
      this.#cache.clear();
      this.#scope = names.scope;
    }
    const refused = this.#vetoed(question, started.policy, at);
    if (refused) return refused;
    const profile = this.#profile;
    const held = this.#cache.get(names, at, this.#answers);
    if (held?.fresh && !question.askAgain) return this.#again(held, question, at, review);

    const pending = this.#cache.begin(names, question.party);
    let found: Found;
    try {
      const lookup = this.options.dereferencer.begin(question.identifier);
      found = await lookUp(
        question,
        {
          roots: started.store.roots,
          policy: started.policy,
          profile,
          requiresRegister: started.domain?.requiresRegister === true,
          dereference: {
            document: async (address) => {
              pending.documents.set(address, undefined);
              const document = await lookup.document(address);
              pending.documents.set(address, document && digestBytes(document.body));
              return document;
            },
            replies: (issuer, party) => lookup.replies(issuer, party),
          },
          at,
          answers: this.#answers,
          served: pending.served,
          using: pending.using,
        },
        review && started.domain?.principalDecides === true,
      );
      if (pending.stale) return overtaken(found.resolution);
      this.#cache.observe(found, pending);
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
    if (changed) return review ? { ...changed, attempted: found.resolution } : changed;
    if (this.#names(question, settings, now).entry !== names.entry) {
      this.#cache.clear();
      return overtaken(found.resolution);
    }
    const kept = this.#cache.get(names, now, this.#answers);
    if (found.resolution.verdict === "pass" && kept?.found !== found)
      return overtaken(found.resolution);
    if (kept && found.notMade) {
      const limited = found.notMade === "limited";
      // TA-8: an unresolved authority question still decides. Reusing a key needs permission
      // or a fetch limit (TA-19), and no other route may stand in for the one down.
      const root = kept.found.resolution.authority.root?.id;
      if (
        !root ||
        ((!found.downRoot || found.downRoot === root) &&
          (limited || settings.domain?.reuseInOutage))
      )
        return this.#again(kept, question, now, review, found);
    }
    if (kept?.found === found) return this.#judge(kept, question, now, settings, review);
    return structuredClone(await this.#decide(found, question, now, settings, review));
  }

  async #again(
    held: Usable,
    question: RootQuestion,
    at: string,
    review: boolean,
    attempted?: Found,
  ): Promise<RootResolution> {
    const settings = this.#current();
    const { verifiedAt, until } = held;
    const judgement = await this.#judge(held, question, at, settings, review);
    if (judgement.reason === "lookup-failed" || judgement.reason === "prohibited") return judgement;
    const lookup = attempted?.notMade;
    const refresh = attempted?.resolution;
    return structuredClone({
      ...judgement,
      reuseUntil: until,
      ...(refresh && {
        attempted: {
          authority: refresh.authority,
          ...(refresh.identity && { identity: refresh.identity }),
        },
      }),
      checkedAt: at,
      expires: until,
      reused: { verifiedAt, ...(lookup && { lookup }) },
    });
  }

  async #judge(
    held: Usable,
    question: RootQuestion,
    at: string,
    settings: RootSettings,
    review: boolean,
  ) {
    const { found, until } = held;
    const names = this.#names(question, settings, at);
    const result = await this.#decide(found, question, at, settings, review);
    const now = this.options.now();
    const current = this.#current();
    const veto = this.#vetoed(question, current.policy, now);
    if (veto) return veto;
    if (
      this.#names(question, current, now).entry !== names.entry ||
      this.#cache.get(names, now, this.#answers)?.found !== found
    )
      return overtaken(found.resolution);
    return structuredClone({ ...result, reuseUntil: until });
  }

  #decide(
    found: Found,
    question: RootQuestion,
    at: string,
    settings: RootSettings,
    review: boolean,
  ) {
    return judged(
      found,
      question,
      settings.continuity,
      settings.domain ?? {},
      {
        policy: settings.policy,
        profile: this.#profile,
        at,
      },
      review,
    );
  }

  /** Recheck every path after the last issuer lookup, before admitting any of the message. */
  current(question: RootQuestion, result: RootResolution): RootResolution {
    const settings = this.#current();
    const now = this.options.now();
    const veto = this.#vetoed(question, settings.policy, now);
    if (veto) return { ...veto, attempted: result };
    if (result.verdict === "ask-principal" && !settings.domain?.principalDecides)
      return { ...result, verdict: "fail" };
    // An independently established first-contact key has no accepted path to cache.
    if (result.verdict === "ask-principal" && !result.change) return result;
    const held = this.#cache.get(this.#names(question, settings, now), now, this.#answers);
    if (
      !held ||
      digestOf(held.found.resolution.authority) !== digestOf(result.authority) ||
      digestOf(held.found.resolution.identity ?? null) !== digestOf(result.identity ?? null)
    )
      return overtaken(result);
    return result;
  }

  /** The caller commits only the paths of an admitted evaluation. */
  continuity(questions: readonly RootQuestion[]): Continuity {
    const settings = this.#current();
    const at = this.options.now();
    const keys = questions.flatMap(
      (question) =>
        this.#cache
          .get(this.#names(question, settings, at), at, this.#answers)
          ?.found.keys.map((k) => k.key) ?? [],
    );
    return withVerified(
      settings.continuity,
      keys.filter(
        (key, i) =>
          keys.findIndex(
            (k) => k.identifier === key.identifier && k.role === key.role && k.kid === key.kid,
          ) === i,
      ),
      this.#profile,
      at,
    );
  }

  #names(question: RootQuestion, { store, policy, domain }: RootSettings, at: string) {
    const { principal } = this.options;
    return namesOf(
      {
        principal,
        profile: this.#profile,
        roots: store.roots,
        policy,
        at,
        ...(domain && { domain }),
      },
      question,
    );
  }

  #vetoed(
    { party, identifier, kid, purpose, actions, claimTypes, subject }: RootQuestion,
    policy: TrustPolicy,
    at: string,
  ): RootResolution | undefined {
    const blocked = vetoOf(policy, { parties: [party, identifier], kid }, at);
    const rules = policy.sourceAuthority;
    const restricted =
      rules.some(({ source }) => source === party) &&
      claimTypes.some(
        (claimType) =>
          assessSourceRules(rules, {
            evaluator: this.options.principal,
            source: party,
            claimType,
            at,
            ...(subject && { subject }),
          }).outcome !== "accepted",
      );
    if (!blocked && !restricted) return undefined;
    const reason = blocked ? "prohibited" : "source-not-authoritative";
    return {
      verdict: "fail",
      reason,
      authority: {
        verdict: "fail",
        reason,
        path: [],
        question: { party, purpose, actions, claimTypes, ...(subject && { subject }) },
      },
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
