// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The trust roots of one principal at work (document 21): look up, remember, and use again within
 * the limits. Each principal gets a resolver of its own, so nothing is shared between two (TA-1).
 */
import { type Digest, digestOf } from "../../core/canonical.js";
import { instantAtOrBefore, instantBefore } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import { assessSourceRules } from "../../mechanisms/trust.js";
import { type TrustPolicy, vetoOf } from "../material.js";
import { type AnswerInUse, SignedAnswers, stillBacked } from "../signed-answers.js";
import { afterRoute, type RouteWord, routesFor } from "./authority.js";
import { type Displaced, namesOf, type Observations, RootCache, type Usable } from "./cache.js";
import {
  type Continuity,
  type FoundKey,
  knownKeys,
  needsExplanation,
  type VerifiedChange,
  withVerified,
} from "./continuity.js";
import { type Dereferencer, LookupNotMade } from "./dereference.js";
import type { AcceptedRoot, RootStoreData } from "./entry.js";
import { type Found, judged, lookUp } from "./lookup.js";
import type {
  AuthorityAnswer,
  RootQuestion,
  RootResolution,
  UnexplainedChange,
} from "./question.js";
import { currentKeys, decideRoute } from "./register-chain.js";
import { boundedProfile, type DomainRules, type RootProfile } from "./settings.js";
import { documentAddress, documentDigest } from "./webid-document.js";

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

/** Evidence attached to a fact, independent of the lifetime of the lookup cache. */
export interface RetainedPath {
  readonly root: AcceptedRoot;
  readonly scope: string;
  readonly backing: readonly AnswerInUse[];
  readonly verifiedAt: string;
}

type PathEnd = "method-changed" | "route-changed";

function routeIndex(routes: ReturnType<typeof routesFor>, entry: AcceptedRoot) {
  const acceptance = digestOf(entry);
  return routes.findIndex(({ root }) => digestOf(root) === acceptance);
}

function wordOf(
  found: ReturnType<typeof decideRoute>["found"] | undefined,
  own: boolean,
): RouteWord {
  switch (found) {
    case undefined:
    case "missing":
      return own ? "accepted" : "absent";
    case "blocked":
      return "refused";
    case "bad-evidence":
      return "invalid";
    default:
      return found;
  }
}

export class RootResolver {
  readonly #cache = new RootCache();
  readonly #answers = new SignedAnswers();
  readonly #profile: RootProfile;
  #scope?: string;
  #queue = Promise.resolve();
  readonly #unsavedEnds = new Map<Digest, PathEnd>();
  readonly #waiting = new Set<Digest>();
  #unsavedWaits = false;
  /** Those of the state that is being saved. */
  #savedWaits: readonly Digest[] = [];
  /** The one change that the principal accepted, for the evaluation that holds this result. */
  readonly #approvedChanges = new WeakMap<RootResolution, UnexplainedChange>();
  readonly #verifiedChanges = new WeakMap<RootResolution, ReadonlyMap<FoundKey, VerifiedChange>>();
  /** Only live facts can hold these references. A lookup can end an old path even after restart. */
  readonly #ended = new WeakMap<RetainedPath, PathEnd>();
  constructor(
    private readonly options: RootResolverOptions,
    private readonly retained?: () => Iterable<{ result: RootResolution; retained: RetainedPath }>,
  ) {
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

  resolve(question: RootQuestion, sender = question.identifier): Promise<RootResolution> {
    return this.#resolve(question, false, sender);
  }

  /** Only the signature check may use the independently found method of a sender under review. */
  resolveForIntegrity(question: RootQuestion, askAgain = false): Promise<RootResolution> {
    return this.#resolve(
      askAgain ? { ...question, askAgain } : question,
      true,
      question.identifier,
    );
  }

  /**
   * The principal's answer accepts one changed sender key for one evaluation (TA-18). It explains
   * no other change on the path, and it counts only while the record shows the same earlier keys.
   */
  approveChange(question: RootQuestion, result: RootResolution): RootResolution {
    const current = this.current(question, result);
    const { change, reason: _reason, ...answer } = current;
    if (
      current.verdict !== "ask-principal" ||
      current.reused ||
      change?.identifier !== question.identifier ||
      change.role !== question.role ||
      change.found !== question.kid
    )
      return current;
    const approved: RootResolution = { ...answer, change, verdict: "pass" };
    this.#approvedChanges.set(approved, change);
    return this.current(question, approved);
  }

  #resolve(question: RootQuestion, review: boolean, sender: Iri): Promise<RootResolution> {
    const asked = structuredClone(question);
    const next = this.#queue.then(() => this.#lookup(asked, review, sender));
    this.#queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async #lookup(question: RootQuestion, review: boolean, sender: Iri): Promise<RootResolution> {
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

    const pending: Observations = {
      party: question.party,
      asked: new Set(),
      documents: new Map(),
      replies: new Map(),
      routes: [],
      methods: new Map(),
    };
    const lookup = this.options.dereferencer.begin(sender);
    const found = await lookUp(
      question,
      {
        roots: started.store.roots,
        policy: started.policy,
        profile,
        requiresRegister: started.domain?.requiresRegister === true,
        dereference: {
          document: async (address) => {
            const document = await lookup.document(address).catch((error) => {
              // A fetch limit is no answer, and no news about a key that is held (TA-19).
              if (!(error instanceof LookupNotMade && error.why === "limited"))
                pending.asked.add(address);
              throw error;
            });
            pending.asked.add(address);
            pending.documents.set(
              address,
              document ? { document, digest: documentDigest(document) } : null,
            );
            return document;
          },
          replies: (issuer, party) => lookup.replies(issuer, party),
        },
        at,
        now: this.options.now,
        answers: this.#answers,
        served: (issuer, digests) => pending.replies.set(issuer, digests),
        // What these words end is known now, whatever becomes of the rest of the lookup.
        heard: (words) => {
          for (const { result, retained } of this.retained?.() ?? [])
            if (
              !this.#ended.has(retained) &&
              stillBacked(retained.backing, words) !== retained.backing
            )
              this.#end(result, retained, "route-changed");
        },
        routes: pending.routes,
        methods: pending.methods,
      },
      review && started.domain?.principalDecides === true,
    );
    const retainedPaths = this.retained;
    if (retainedPaths && pending.documents.size)
      await this.#cache.checkRetainedMethods(pending, retainedPaths(), profile, at);
    for (const answer of found.news) this.#answers.add(answer);
    const { authority, identity } = found.resolution;
    // The principal may have changed their mind while the lookup ran. A root that they removed
    // meanwhile, or that expired, says nothing about the answers of the others.
    const settings = this.#current();
    const now = this.options.now();
    const limited = found.notMade === "limited";
    this.#cache.observe(
      pending,
      (previous, entry) => this.#displaced(previous, entry, authority, pending, settings, now),
      retainedPaths &&
        ((changed) => {
          for (const { result, retained } of retainedPaths()) {
            if (this.#ended.has(retained)) continue;
            const change = changed(result, retained.root);
            const known = change === "suspended" || change === "stands";
            const ended =
              (known ? undefined : change) ??
              (this.#answers.left(retained.backing) !== retained.backing
                ? "route-changed"
                : undefined);
            if (ended) this.#end(result, retained, ended);
            // TA-10: what was admitted by a later route waits as well, until it is asked again.
            else if (known) this.#wait(result, retained, change === "suspended");
          }
        }),
    );
    if (refuses(authority.reason)) this.#cache.forget("authority", names);
    if (refuses(identity?.reason)) this.#cache.forget("identity", names);
    // What ended while the lookup ran counts for its own answer too, before anything uses it.
    const live =
      found.resolution.verdict === "pass" || found.resolution.verdict === "ask-principal"
        ? this.#displaced(found.resolution, found.entry, authority, pending, settings, now)
        : undefined;
    if (live !== "ended" && live !== "suspended") this.#cache.put(names, found, at, profile);

    const changed = this.#vetoed(
      { ...question, kid: found.resolution.identity?.method?.kid ?? question.kid },
      settings.policy,
      now,
    );
    if (changed) return review ? { ...changed, attempted: found.resolution } : changed;
    if (this.#names(question, settings, now).entry !== names.entry) {
      this.#cache.clear();
      return overtaken(found.resolution);
    }
    const kept = this.#cache.get(names, now, this.#answers);
    if (found.resolution.verdict === "pass" && kept?.found !== found)
      return overtaken(found.resolution);
    if (kept && found.notMade) {
      // TA-8: an unresolved authority question still decides. Reusing a key needs permission
      // or a fetch limit (TA-19), and no other route may stand in for the one down.
      const root = kept.found.entry;
      const reached = found.entry ? digestOf(found.entry) : found.downRoot;
      if (!root || (reached === digestOf(root) && (limited || settings.domain?.reuseInOutage))) {
        this.#cache.resume(names);
        return this.#again(kept, question, now, review, found);
      }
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
    const result = structuredClone({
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
    const changes = this.#verifiedChanges.get(judgement);
    if (changes) this.#verifiedChanges.set(result, changes);
    return result;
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
    const changes = new Map<FoundKey, VerifiedChange>();
    const result = await this.#decide(found, question, at, settings, review, changes);
    const now = this.options.now();
    const current = this.#current();
    const veto = this.#vetoed(
      { ...question, kid: found.resolution.identity?.method?.kid ?? question.kid },
      current.policy,
      now,
    );
    if (veto) return veto;
    if (
      this.#names(question, current, now).entry !== names.entry ||
      this.#cache.get(names, now, this.#answers)?.found !== found
    )
      return overtaken(found.resolution);
    const checked = structuredClone({ ...result, reuseUntil: until });
    if (checked.verdict === "pass") {
      if (this.#needsExplanation(found, current, now, changes)) return overtaken(result);
      if (changes.size) this.#verifiedChanges.set(checked, changes);
    }
    return checked;
  }

  #needsExplanation(
    found: Found,
    { continuity, policy }: RootSettings,
    at: string,
    changes?: ReadonlyMap<FoundKey, VerifiedChange>,
    approved?: UnexplainedChange,
  ) {
    const context = { policy, profile: this.#profile, at };
    const accepted = (key: FoundKey) =>
      !!approved &&
      isChange(approved, key) &&
      digestOf(knownKeys(continuity, key, this.#profile, at)) === digestOf(approved.known);
    return found.keys.some(
      ({ key, explained }) =>
        !explained &&
        !accepted(key) &&
        needsExplanation(continuity, key, context, changes?.get(key)),
    );
  }

  #decide(
    found: Found,
    question: RootQuestion,
    at: string,
    settings: RootSettings,
    review: boolean,
    changes?: Map<FoundKey, VerifiedChange>,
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
      changes,
    );
  }

  #end(result: RootResolution, path: RetainedPath, how: PathEnd) {
    this.#wait(result, path, false);
    this.#ended.set(path, how);
    this.#unsavedEnds.set(digestOf([result, path]), how);
  }

  #wait(result: RootResolution, path: RetainedPath, waits: boolean) {
    if (!waits && !this.#waiting.size) return;
    const name = digestOf([result, path]);
    if (this.#waiting.has(name) === waits) return;
    if (waits) this.#waiting.add(name);
    else this.#waiting.delete(name);
    this.#unsavedWaits = true;
  }

  /** Whether an earlier route was down when this path was last asked about (TA-10). */
  waits(result: RootResolution, path: RetainedPath): boolean {
    return this.#waiting.size > 0 && this.#waiting.has(digestOf([result, path]));
  }

  /** Which of these saved paths wait. They wait after a restart too. */
  waiting(
    paths: Iterable<{ result: RootResolution; retained: RetainedPath; expired?: boolean }>,
  ): Digest[] {
    this.#savedWaits = [];
    if (!this.#waiting.size) return [];
    const at = this.options.now();
    const names = new Set<Digest>();
    const over = new Set<Digest>();
    for (const { result, retained, expired } of paths) {
      const name = digestOf([result, retained]);
      if (!this.#waiting.has(name)) continue;
      if (
        !expired &&
        [result.reuseUntil, result.expires, retained.root.expiresAt].every(
          (end) => !!end && instantBefore(at, end),
        )
      )
        names.add(name);
      else over.add(name);
    }
    // Nothing can rest on an expired path again, so it waits for nothing either.
    for (const name of over) if (!names.has(name)) this.#waiting.delete(name);
    this.#savedWaits = [...names];
    return [...names];
  }

  restoreWaiting(names: readonly string[]) {
    for (const name of names) this.#waiting.add(name as Digest);
  }

  get hasUnsavedEnds() {
    return this.#unsavedEnds.size > 0 || this.#unsavedWaits;
  }

  savedEnds() {
    this.#unsavedEnds.clear();
    this.#unsavedWaits = false;
    if (!this.#waiting.size) return;
    // A path that was given up waits for nothing.
    const held = new Set(this.#savedWaits);
    for (const { result, retained } of this.retained?.() ?? [])
      held.add(digestOf([result, retained]));
    for (const name of this.#waiting) if (!held.has(name)) this.#waiting.delete(name);
  }

  endReason(path: RetainedPath) {
    return this.#ended.get(path);
  }

  unsavedEnd(result: RootResolution, path: RetainedPath) {
    return this.#unsavedEnds.get(digestOf([result, path]));
  }

  /**
   * Whether an earlier answer would not pass now, by the walk of a live lookup over what this one
   * saw of the routes to the same party (TA-7, TA-8, TA-10). A route it did not see is taken to
   * say what it said when the answer was made: nothing before the answer's own route, and yes there.
   * It ends only when signed evidence denies or replaces it. It is suspended while an earlier route
   * is known to be down, or another route gives no clear answer. It stands again only when a lookup
   * came to the answer's own route, which accepted, and no route before it had an entry. A fetch
   * limit does not stop the use of a method already held (TA-19).
   */
  #displaced(
    { authority: { question }, identity }: RootResolution,
    entry: AcceptedRoot | undefined,
    { question: asked }: AuthorityAnswer,
    seen: Observations,
    settings: RootSettings,
    at: string,
  ): Displaced {
    if (!entry || !question || !asked || question.party !== asked.party) return;
    const routes = this.#routes(question, settings, at);
    const own = routeIndex(routes, entry);
    if (own < 0) return;
    let waiting: RouteWord | undefined;
    let unclear = false;
    let earlier = false;
    // Whether every route before the answer's own was asked and has no entry.
    let unopposed = true;
    for (const [index, { root }] of routes.entries()) {
      const route = seen.routes.find((route) => digestOf(route.root) === digestOf(root));
      const decision = route && decideRoute(route, question, at);
      if (index < own && decision?.found !== "absent") unopposed = false;
      const word = wordOf(decision?.found, index === own);
      const next = afterRoute(word, waiting !== undefined);
      if (word === "down" && index < own)
        earlier ||= !(decision && "limited" in decision && decision.limited);
      if (next === "waits") waiting = word;
      // Its own route no longer says yes, so nothing can bring it back.
      if (word === "conflict" && index === own) return "ended";
      unclear ||= word === "conflict";
      if (next !== "decides") continue;
      if (word === "conflict" || word === "invalid") return "suspended";
      if (word !== "accepted") return "ended";
      const reply = decision?.found === "accepted" ? decision.reply : undefined;
      const gives = this.#givesKey(identity, index === own, root, reply, seen, at);
      if (!gives) return gives === undefined ? "suspended" : "ended";
      return unopposed && index === own && decision?.found === "accepted" ? "stands" : undefined;
    }
    // An outage alone is no news. No route at all is.
    if (!waiting) return "ended";
    // TA-8, TA-10: while a route is down, no answer of a route after it may be used, and none at
    // all while another route contradicts itself. Neither shows that the answer was wrong.
    return earlier || unclear ? "suspended" : undefined;
  }

  /** Whether the route that decides now still gives the key of the earlier answer. A document that
   * the lookup never asked for is no news about the key. One that it could not read leaves it open. */
  #givesKey(
    answer: RootResolution["identity"],
    own: boolean,
    root: AcceptedRoot,
    reply: Parameters<typeof currentKeys>[0] | undefined,
    { asked, documents, methods }: Observations,
    at: string,
  ): boolean | undefined {
    const method = answer?.method;
    if (!method) return own;
    const { identifier, role, kid } = method;
    // A register names the party's own keys. An agent's come from its own document.
    if (reply && role !== "actor") return currentKeys(reply, at).some((key) => key.kid === kid);
    if (own) return true;
    if (root.root === identifier && root.onlyKey !== undefined && root.onlyKey !== kid)
      return false;
    const shown = methods.get(role === "actor" ? `actor:${identifier}` : identifier);
    if (shown)
      return shown.some(
        (key) => key.kid === kid && (!key.validUntil || instantBefore(at, key.validUntil)),
      );
    const address = documentAddress(identifier);
    if (!asked.has(address)) return true;
    // It was read for something else. The key stands when this is the document that gave it.
    const read = documents.get(address)?.digest;
    if (!read) return undefined;
    return answer.path.some(({ says, evidence }) => says === "key" && evidence === read);
  }

  #routes(question: Parameters<typeof routesFor>[0], settings: RootSettings, at: string) {
    return routesFor(question, {
      roots: settings.store.roots,
      requiresRegister: settings.domain?.requiresRegister === true,
      at,
    }).filter(({ inScope }) => inScope);
  }

  /** Bind the selected route and any higher-priority routes, independently of policy.
   * Current policy is applied to the original question on every use. */
  #route(question: RootQuestion, settings: RootSettings, at: string, entry: AcceptedRoot) {
    const routes = this.#routes(question, settings, at);
    const index = routeIndex(routes, entry);
    const selected = routes[index];
    if (!selected) return undefined;
    return {
      root: selected.root,
      scope: digestOf({
        principal: this.options.principal,
        profile: this.#profile,
        routes: routes.slice(0, index + 1),
      }),
    };
  }

  retain(question: RootQuestion, result: RootResolution): RetainedPath | undefined {
    const settings = this.#current();
    const at = this.options.now();
    if (this.#recheck(question, result, settings, at).verdict !== "pass") return;
    const held = this.#cache.get(this.#names(question, settings, at), at, this.#answers);
    const entry = held?.found.entry;
    const route = entry && this.#route(question, settings, at, entry);
    if (held && route)
      return structuredClone({
        ...route,
        backing: held.found.backing,
        verifiedAt: held.verifiedAt,
      });
  }

  /** Recheck every path after the last issuer lookup, before admitting any of the message. */
  current(question: RootQuestion, result: RootResolution, retained?: RetainedPath): RootResolution {
    return this.#recheck(question, result, this.#current(), this.options.now(), retained);
  }

  #recheck(
    question: RootQuestion,
    result: RootResolution,
    settings: RootSettings,
    now: string,
    retained?: RetainedPath,
  ): RootResolution {
    if (result.verdict !== "pass" && result.verdict !== "ask-principal") return result;
    const veto = this.#vetoed(
      { ...question, kid: result.identity?.method?.kid ?? result.change?.found ?? question.kid },
      settings.policy,
      now,
    );
    if (veto) return { ...veto, attempted: result, ...(retained && { ended: "blocked" as const }) };
    // The register and every signer on the accepted route can be blocked independently.
    const blocked = result.authority.path.some(
      ({ at, says, about, signedBy }) =>
        (says === "accepted" || says === "delegates" || says === "authorized") &&
        vetoOf(settings.policy, { parties: about ? [at, about] : [at], kid: signedBy }, now),
    );
    if (blocked)
      return {
        ...result,
        verdict: "fail",
        reason: "prohibited",
        ...(retained && { attempted: result, ended: "blocked" as const }),
      };
    if (result.reused?.lookup === "down" && !settings.domain?.reuseInOutage)
      return overtaken(result, retained && "route-changed");
    const approved = this.#approvedChanges.get(result);
    if ((result.verdict === "ask-principal" || approved) && !settings.domain?.principalDecides)
      return { ...result, verdict: "fail", reason: "source-unknown" };
    if (retained) {
      const acceptance = digestOf(retained.root);
      if (!settings.store.roots.some((root) => digestOf(root) === acceptance))
        return overtaken(result, "root-removed");
      if (
        !instantBefore(now, retained.root.expiresAt) ||
        !result.reuseUntil ||
        !instantBefore(now, result.reuseUntil) ||
        !result.expires ||
        !instantBefore(now, result.expires)
      )
        return overtaken(result, "expired");
      const ended = this.endReason(retained);
      if (ended) return overtaken(result, ended);
      const route = this.#route(question, settings, now, retained.root);
      if (
        route?.scope !== retained.scope ||
        !instantAtOrBefore(retained.verifiedAt, result.checkedAt) ||
        !instantAtOrBefore(result.checkedAt, now) ||
        this.#answers.left(retained.backing) !== retained.backing
      )
        return overtaken(result, "route-changed");
      // An earlier route is down, so this path has to be asked about again.
      if (this.waits(result, retained)) return overtaken(result);
      return result;
    }
    const names = this.#names(question, settings, now);
    if (names.scope !== this.#scope) return overtaken(result);
    // An independently established first-contact key has no accepted path to cache.
    if (result.verdict === "ask-principal" && !result.change) {
      if (result.expires && !instantBefore(now, result.expires))
        return { ...result, verdict: "fail", reason: "unknown-key" };
      return result;
    }
    const held = this.#cache.get(names, now, this.#answers);
    let identity = held?.found.resolution.identity;
    // A changed issuer's key is withheld from the caller of resolve(), even for review.
    if (result.change && !result.identity?.method && identity) {
      const { method: _method, ...path } = identity;
      identity = path;
    }
    if (
      !held ||
      // An earlier route went down since, so this answer has to be asked again.
      held.suspended ||
      digestOf(held.found.resolution.authority) !== digestOf(result.authority) ||
      digestOf(identity ?? null) !== digestOf(result.identity ?? null)
    )
      return overtaken(result);
    if (
      result.verdict === "pass" &&
      this.#needsExplanation(held.found, settings, now, this.#verifiedChanges.get(result), approved)
    )
      return overtaken(result);
    return result;
  }

  /** Check and collect all the keys against the same settings and instant. */
  admission(
    paths: readonly { question: RootQuestion; result: RootResolution; retained?: RetainedPath }[],
    admitted = true,
  ) {
    const settings = this.#current();
    const at = this.options.now();
    // A veto on any path takes precedence over an unrelated change of policy or store.
    let failure: { question: RootQuestion; result: RootResolution } | undefined;
    for (const { question, result, retained } of paths) {
      const checked = this.#recheck(question, result, settings, at, retained);
      if (checked.verdict === "pass") continue;
      if (!failure || checked.reason === "prohibited") failure = { question, result: checked };
    }
    if (failure) return { failure };
    return {
      continuity: this.continuity(
        paths.filter((p) => !p.retained).map((p) => p.question),
        settings,
        at,
        // A key that the principal accepted for one message becomes known only with that message.
        admitted ? [] : paths.flatMap(({ result }) => this.#approvedChanges.get(result) ?? []),
      ),
    };
  }

  /** The caller commits only the paths of an admitted evaluation. */
  continuity(
    questions: readonly RootQuestion[],
    settings = this.#current(),
    at = this.options.now(),
    withheld: readonly UnexplainedChange[] = [],
  ): Continuity {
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
          !withheld.some((change) => isChange(change, key)) &&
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
    const reason = sourceVeto(policy, this.options.principal, party, claimTypes, subject, at, {
      identifier,
      kid,
    });
    if (!reason) return undefined;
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

/** A trial can exclude a party without fetching a route or assuming a particular key. */
export function sourceVeto(
  policy: TrustPolicy,
  evaluator: Iri,
  source: Iri,
  claimTypes: readonly string[],
  subject: Iri | undefined,
  at: string,
  method?: Pick<RootQuestion, "identifier" | "kid">,
) {
  if (
    vetoOf(
      policy,
      { parties: method ? [source, method.identifier] : [source], kid: method?.kid },
      at,
    )
  )
    return "prohibited" as const;
  const rules = policy.sourceAuthority;
  if (
    rules.some((rule) => rule.source === source) &&
    claimTypes.some(
      (claimType) =>
        assessSourceRules(rules, {
          evaluator,
          source,
          claimType,
          at,
          ...(subject && { subject }),
        }).outcome !== "accepted",
    )
  )
    return "source-not-authoritative" as const;
}

const isChange = (
  { identifier, role, found }: UnexplainedChange,
  key: Pick<FoundKey, "identifier" | "role" | "kid">,
) => key.identifier === identifier && key.role === role && key.kid === found;

/** What an authenticated answer can say against a party or a key. */
const refuses = (reason: RootResolution["reason"]) =>
  reason === "source-not-authoritative" ||
  reason === "status-withdrawn" ||
  reason === "source-unknown" ||
  reason === "unknown-key" ||
  reason === "sender-key-mismatch";

/** Something changed while the lookup ran, so its answer is not one for now. */
const overtaken = (result: RootResolution, ended?: RootResolution["ended"]): RootResolution => ({
  verdict: "indeterminate",
  reason: "lookup-failed",
  authority: result.authority,
  checkedAt: result.checkedAt,
  ...(ended && { ended, attempted: result }),
});
