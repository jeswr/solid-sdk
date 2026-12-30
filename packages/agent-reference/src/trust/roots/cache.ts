// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Answers that may be used again (TA-6 to TA-8). It lives in memory only: no file can fill it. An
 * entry is found only by everything it was made under, and is judged again on every use.
 */
import { type Digest, digestOf } from "../../core/canonical.js";
import { instantAtOrBefore, instantBefore } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import type { TrustPolicy } from "../material.js";
import type { SignedAnswers } from "../signed-answers.js";
import type { FetchedDocument } from "./dereference.js";
import type { AcceptedRoot } from "./entry.js";
import type { Found } from "./lookup.js";
import type { RootQuestion, RootResolution, RootStep } from "./question.js";
import type { Observation } from "./register-chain.js";
import type { DomainRules, RootProfile } from "./settings.js";
import { type DocumentKey, documentAddress, webIdKeys } from "./webid-document.js";

const sorted = (items: readonly string[]) => [...new Set(items)].sort();

export interface CacheScope {
  readonly principal: Iri;
  readonly profile: RootProfile;
  readonly roots: readonly AcceptedRoot[];
  readonly policy: TrustPolicy;
  readonly domain?: DomainRules;
  readonly at: string;
}

/** The names of a question under one scope. Two that match in all three may share an entry. */
export interface EntryNames {
  /** The whole binding of TA-6. A changed root, policy or profile gives another name. */
  readonly entry: string;
  readonly scope: string;
  /** Without whose key it is: every question that the same authority answer decides. */
  readonly authority: string;
  /** The key alone, for any purpose. */
  readonly identity: string;
}
export function namesOf(
  { principal, profile, roots, policy, domain, at }: CacheScope,
  { party, identifier, role, kid, purpose, subject, claimTypes, actions, discover }: RootQuestion,
): EntryNames {
  const scope = digestOf({
    principal,
    profile,
    roots: digestOf(
      roots.filter(
        ({ addedAt, expiresAt }) => instantAtOrBefore(addedAt, at) && instantBefore(at, expiresAt),
      ),
    ),
    requiresRegister: domain?.requiresRegister === true,
    policy: digestOf(policy),
  });
  const authority = digestOf({
    scope,
    party,
    purpose,
    subject: subject ?? null,
    claimTypes: sorted(claimTypes),
    actions: sorted(actions),
  });
  const identity = digestOf({ party, identifier, role, kid, ...(discover && { discover }) });
  return { entry: digestOf([authority, identity]), scope, authority, identity };
}

/** `found` holds the route it took and the digest of every reply and document it rests on. */
interface Entry {
  readonly names: EntryNames;
  readonly found: Found;
  readonly verifiedAt: string;
  readonly askAgainAt: string;
  readonly until: string;
  /** A lookup found an earlier route down, so this answer waits until it is asked again (TA-10). */
  readonly suspended?: true;
}
export interface Usable extends Pick<Entry, "found" | "verifiedAt" | "until" | "suspended"> {
  /** Whether it may be used without asking again. */
  readonly fresh: boolean;
}
/** What one lookup learned, including evidence outside its final path. */
export interface Observations {
  readonly party: Iri;
  /** The addresses asked for, also those that gave no answer. One that a fetch limit kept from
   * being read is not among them. */
  readonly asked: Set<string>;
  readonly documents: Map<string, { document: FetchedDocument; digest: Digest } | null>;
  readonly replies: Map<Iri, readonly Digest[]>;
  readonly routes: Observation[];
  readonly methods: Map<string, readonly DocumentKey[]>;
}

/** What a lookup says about an earlier answer. No word: it learned nothing about it. */
export type Displaced = "ended" | "suspended" | "stands" | undefined;

/** The part of a path that an accepted answer rests on. The routes before it had no entry. */
const accepted = (path: readonly RootStep[]) =>
  path.slice(
    Math.max(
      0,
      path.findLastIndex(({ kind, says }) => kind === "accepted-root" && says === "accepted"),
    ),
  );

const later = (at: string, seconds: number) =>
  new Date(Date.parse(at) + seconds * 1000).toISOString();

export class RootCache {
  readonly #entries = new Map<string, Entry>();
  constructor(private readonly limit = 1024) {}

  /** A change of roots or policy ends the old entries even if the principal later changes back. */
  clear(): void {
    this.#entries.clear();
  }

  /** A lookup may have read a different controller or relationship on the same document.
   * Reuse the fetched bytes to check the original binding, without another request. */
  async checkRetainedMethods(
    pending: Observations,
    retained: Iterable<{ result: RootResolution }>,
    profile: RootProfile,
    at: string,
  ) {
    const check = async (identifier: Iri, role: "actor" | "issuer" | "root", evidence?: Digest) => {
      const name = role === "actor" ? "actor:" + identifier : identifier;
      const fetched = pending.documents.get(documentAddress(identifier));
      if (!fetched || fetched.digest === evidence || pending.methods.has(name)) return;
      const keys = await webIdKeys(identifier, role, fetched.document, profile.algorithms, at);
      if (keys) pending.methods.set(name, keys.keys);
    };
    for (const { result } of retained) {
      const { identity, authority } = result;
      const method = identity?.method;
      if (method?.method) {
        const step = identity?.path.find(({ kind, says }) => kind === "document" && says === "key");
        await check(
          method.identifier,
          method.role === "actor" ? "actor" : "issuer",
          step?.evidence,
        );
      }
      const root = authority.root;
      if (root?.key) {
        const step = authority.path.find(({ kind, at }) => kind === "document" && at === root.id);
        await check(root.id, "root", step?.evidence);
      }
    }
  }

  /** A document can change, or an issuer can stop serving a reply, whatever its signing time. */
  observe(
    pending: Observations,
    displaced: (answer: RootResolution, entry?: AcceptedRoot) => Displaced,
    invalidate?: (
      changed: (
        result: RootResolution,
        entry: AcceptedRoot,
      ) => "method-changed" | "route-changed" | Exclude<Displaced, "ended">,
    ) => void,
  ): void {
    const steps = ({ authority, identity }: RootResolution) => {
      const part = authority.verdict === "pass" ? accepted : (path: readonly RootStep[]) => path;
      return [...part(authority.path), ...part(identity?.path ?? [])].filter(
        ({ kind, says }) => kind === "document" && says !== "unreachable",
      );
    };
    const documents = pending.documents;
    // Serving an unexpired reply again at the issuer's authenticated HTTPS address reaffirms it.
    const { replies, party } = pending;
    const changed = (result: RootResolution, entry?: AcceptedRoot) => {
      const { path, question, verdict } = result.authority;
      const edited = steps(result).some(({ at, evidence }) => {
        const next = documents.get(documentAddress(at));
        return next === null || (next && next.digest !== evidence);
      });
      if (edited) {
        const method = result.identity?.method;
        const root = result.authority.root;
        if (method?.method) {
          const keys = pending.methods.get(
            method.role === "actor" ? "actor:" + method.identifier : method.identifier,
          );
          if (keys && !keys.some((key) => key.method === method.method && key.kid === method.kid))
            return "method-changed" as const;
        }
        if (root?.key && pending.methods.get(root.id)?.every((key) => key.kid !== root.key))
          return "method-changed" as const;
        return "route-changed" as const;
      }
      const now = displaced(result, entry);
      if (
        now === "ended" ||
        (question?.party === party &&
          (verdict === "pass" ? accepted(path) : path).some(
            ({ says, at, evidence }) =>
              (says === "authorized" || says === "delegates" || says === "contradictory") &&
              evidence &&
              replies.get(at)?.includes(evidence) === false,
          ))
      )
        return "route-changed" as const;
      return now;
    };
    for (const [name, entry] of this.#entries) {
      const change = changed(entry.found.resolution, entry.found.entry);
      if (change === "suspended") this.#entries.set(name, { ...entry, suspended: true });
      else if (change === "stands") {
        // It waits for nothing now, and keeps the times that it had.
        const { suspended: _, ...rest } = entry;
        if (entry.suspended) this.#entries.set(name, rest);
      } else if (change) this.#entries.delete(name);
    }
    invalidate?.(changed);
  }

  get size(): number {
    return this.#entries.size;
  }

  get(names: EntryNames, at: string, answers: SignedAnswers): Usable | undefined {
    const name = this.#entries.has(names.authority) ? names.authority : names.entry;
    const entry = this.#entries.get(name);
    if (!entry) return undefined;
    // An entry covers all of its claims or none, so losing one ends it.
    const { backing } = entry.found;
    const ended = backing.length > 0 && answers.left(backing) !== backing;
    // A clock that went back gives no more time than was allowed at first.
    if (ended || !instantBefore(at, entry.until) || instantBefore(at, entry.verifiedAt)) {
      this.#entries.delete(name);
      return undefined;
    }
    const { found, verifiedAt, until, askAgainAt, suspended } = entry;
    const fresh = !suspended && instantBefore(at, askAgainAt);
    return { found, verifiedAt, until, fresh, ...(suspended && { suspended }) };
  }

  /**
   * Every route before the one that answered was asked again, so the answer waits for none. Its
   * own route is down, so each question looks again and a later withdrawal is seen (TA-8).
   */
  resume(names: EntryNames): void {
    const entry = this.#entries.get(names.entry);
    if (!entry?.suspended) return;
    const { suspended: _, ...rest } = entry;
    this.#entries.set(names.entry, { ...rest, askAgainAt: entry.verifiedAt });
  }

  /** Keep what a lookup established. Nothing is kept that expires before it could be used. */
  put(
    names: EntryNames,
    found: Found,
    at: string,
    { askAgainSeconds, reuseSeconds }: RootProfile,
  ): void {
    const { resolution } = found;
    if (!resolution.expires || resolution.verdict === "ask-principal") return;
    // TA-8: a conflict replaces every answer to this authority question and always asks again.
    const conflict = resolution.reason === "indeterminate-policy";
    if (conflict) this.forget("authority", names);
    else this.#entries.delete(names.authority);
    const limit = later(at, reuseSeconds);
    const until = instantBefore(resolution.expires, limit) ? resolution.expires : limit;
    const name = conflict ? names.authority : names.entry;
    this.#entries.delete(name);
    this.#entries.set(name, {
      names,
      found,
      verifiedAt: at,
      askAgainAt: conflict ? at : later(at, askAgainSeconds),
      until,
    });
    // The oldest goes first. Losing an entry costs a lookup and never an answer.
    if (this.#entries.size > this.limit) {
      const [oldest] = this.#entries.keys();
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }

  /** A refusal or conflict ends every entry that rests on the affected question (TA-7, TA-8). */
  forget(part: "authority" | "identity", refused: EntryNames): void {
    const same = ({ names }: { readonly names: EntryNames }) => names[part] === refused[part];
    for (const [name, entry] of this.#entries) if (same(entry)) this.#entries.delete(name);
  }
}
