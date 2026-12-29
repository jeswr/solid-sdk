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
import type { AcceptedRoot } from "./entry.js";
import type { Found } from "./lookup.js";
import type { RootQuestion } from "./question.js";
import type { DomainRules, RootProfile } from "./settings.js";
import { documentAddress } from "./webid-document.js";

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
  { party, identifier, role, kid, purpose, subject, claimTypes, actions }: RootQuestion,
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
  const identity = digestOf({ party, identifier, role, kid });
  return { entry: digestOf([authority, identity]), scope, authority, identity };
}

/** `found` holds the route it took and the digest of every reply and document it rests on. */
interface Entry {
  readonly names: EntryNames;
  readonly found: Found;
  readonly verifiedAt: string;
  readonly askAgainAt: string;
  readonly until: string;
}
export interface Usable extends Pick<Entry, "found" | "verifiedAt" | "until"> {
  /** Whether it may be used without asking again. */
  readonly fresh: boolean;
}
/** A lookup under way. What is learned meanwhile can keep its answer out of the cache. */
export interface Pending {
  readonly names: EntryNames;
  readonly party: Iri;
  stale: boolean;
  readonly documents: Map<string, string | undefined>;
  readonly served: Map<Iri, readonly Digest[]>;
  readonly using: Map<Iri, Digest>;
}

const later = (at: string, seconds: number) =>
  new Date(Date.parse(at) + seconds * 1000).toISOString();

export class RootCache {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Set<Pending>();
  constructor(private readonly limit = 1024) {}

  /** A change of roots or policy ends the old entries even if the principal later changes back. */
  clear(): void {
    this.#entries.clear();
    for (const pending of this.#pending) pending.stale = true;
  }

  /** A document can change, or an issuer can stop serving a reply, whatever its signing time. */
  observe(found: Found, pending: Pending): void {
    if (pending.stale) return;
    const steps = (answer: Found) =>
      [...answer.resolution.authority.path, ...(answer.resolution.identity?.path ?? [])].filter(
        ({ kind, says }) => kind === "document" && says !== "unreachable",
      );
    const documents = steps(found);
    const conflicts = found.resolution.authority.path.filter(
      ({ says }) => says === "contradictory",
    );
    const missing = (issuer: Iri, digest: Digest) =>
      pending.served.get(issuer)?.includes(digest) === false;
    for (const other of this.#pending) {
      if (
        other !== pending &&
        (documents.some(({ at, evidence }) => {
          const address = documentAddress(at);
          return other.documents.has(address) && other.documents.get(address) !== evidence;
        }) ||
          (other.party === pending.party &&
            [...other.using].some(([issuer, digest]) => missing(issuer, digest))))
      )
        other.stale = true;
    }
    for (const [name, entry] of this.#entries) {
      const { path, question } = entry.found.resolution.authority;
      if (
        steps(entry.found).some((old) =>
          documents.some((next) => old.at === next.at && old.evidence !== next.evidence),
        ) ||
        (question?.party === pending.party &&
          path.some(
            ({ says, at, evidence }) =>
              (says === "authorized" || says === "delegates" || says === "contradictory") &&
              evidence &&
              missing(at, evidence),
          ))
      ) {
        this.#entries.delete(name);
      } else if (
        entry.names.authority === pending.names.authority &&
        conflicts.some(({ evidence }) => path.some((old) => old.evidence === evidence))
      ) {
        // A refresh found the held reply in conflict. Keep the verdict for this question
        // only while both replies and the path to them are current.
        let until = entry.until;
        for (const { expiresAt } of found.resolution.authority.path) {
          if (expiresAt && instantBefore(expiresAt, until)) until = expiresAt;
        }
        this.#entries.set(name, { ...entry, found, until });
      }
    }
  }

  get size(): number {
    return this.#entries.size;
  }

  get({ entry: name }: EntryNames, at: string, answers: SignedAnswers): Usable | undefined {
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
    const { found, verifiedAt, until, askAgainAt } = entry;
    return { found, verifiedAt, until, fresh: instantBefore(at, askAgainAt) };
  }

  begin(names: EntryNames, party: Iri): Pending {
    const pending: Pending = {
      names,
      party,
      stale: false,
      documents: new Map(),
      served: new Map(),
      using: new Map(),
    };
    this.#pending.add(pending);
    return pending;
  }
  end(pending: Pending): void {
    this.#pending.delete(pending);
  }

  /** Keep what a lookup established. Nothing is kept that expires before it could be used. */
  put(
    pending: Pending,
    found: Found,
    at: string,
    { askAgainSeconds, reuseSeconds }: RootProfile,
  ): void {
    const { resolution } = found;
    if (pending.stale || resolution.verdict !== "pass" || !resolution.expires) return;
    const limit = later(at, reuseSeconds);
    const until = instantBefore(resolution.expires, limit) ? resolution.expires : limit;
    const { names } = pending;
    this.#entries.delete(names.entry);
    this.#entries.set(names.entry, {
      names,
      found,
      verifiedAt: at,
      askAgainAt: later(at, askAgainSeconds),
      until,
    });
    // The oldest goes first. Losing an entry costs a lookup and never an answer.
    if (this.#entries.size > this.limit) {
      const [oldest] = this.#entries.keys();
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }

  /** An authenticated refusal ends every entry that rests on what it refused (TA-7). */
  forget(part: "authority" | "identity", refused: EntryNames): void {
    const same = ({ names }: { readonly names: EntryNames }) => names[part] === refused[part];
    for (const [name, entry] of this.#entries) if (same(entry)) this.#entries.delete(name);
    for (const pending of this.#pending) if (same(pending)) pending.stale = true;
  }
}
