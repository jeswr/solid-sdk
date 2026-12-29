// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Answers that may be used again (TA-6 to TA-8). It lives in memory only: no file can fill it. An
 * entry is found only by everything it was made under, and is judged again on every use.
 */
import { type Digest, digestBytes, digestOf } from "../../core/canonical.js";
import { instantAtOrBefore, instantBefore } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import type { TrustPolicy } from "../material.js";
import type { SignedAnswers } from "../signed-answers.js";
import type { FetchedDocument } from "./dereference.js";
import type { AcceptedRoot } from "./entry.js";
import type { Found } from "./lookup.js";
import type { RootQuestion, RootResolution } from "./question.js";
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
  readonly documents: Map<string, { document: FetchedDocument; digest: Digest; read: number }>;
  readonly replies: Map<
    Iri,
    { read: number; messages: ReadonlySet<string>; served?: readonly Digest[] }
  >;
  readonly routes: Observation[];
  readonly methods: Map<string, readonly DocumentKey[]>;
  readonly observed: ((found: Found) => boolean)[];
}

const later = (at: string, seconds: number) =>
  new Date(Date.parse(at) + seconds * 1000).toISOString();

export class RootCache {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Set<Pending>();
  #reads = 0;
  constructor(private readonly limit = 1024) {}

  /** A change of roots or policy ends the old entries even if the principal later changes back. */
  clear(): void {
    this.#entries.clear();
    for (const pending of this.#pending) pending.stale = true;
  }

  documentRead(pending: Pending, address: string, document: FetchedDocument): void {
    pending.documents.set(address, {
      document,
      digest: digestBytes(document.body),
      read: ++this.#reads,
    });
  }

  repliesRead(pending: Pending, issuer: Iri, messages: readonly string[]): void {
    pending.replies.set(issuer, { read: ++this.#reads, messages: new Set(messages) });
  }

  /** Compare readings of the same resource, regardless of which lookup finishes first. */
  #supersedes(newer: Pending, older: Pending): boolean {
    for (const [address, next] of newer.documents) {
      const previous = older.documents.get(address);
      if (previous && previous.read < next.read && previous.digest !== next.digest) return true;
    }
    if (newer.party !== older.party) return false;
    for (const [issuer, next] of newer.replies) {
      const previous = older.replies.get(issuer);
      if (
        previous &&
        previous.read < next.read &&
        (previous.messages.size !== next.messages.size ||
          [...previous.messages].some((message) => !next.messages.has(message)))
      )
        return true;
    }
    return false;
  }

  overtaken(pending: Pending, found: Found): boolean {
    return (
      pending.stale ||
      pending.observed.some((changed) => changed(found)) ||
      [...this.#pending].some((other) => !other.stale && this.#supersedes(other, pending))
    );
  }

  /** A lookup may have read a different controller or relationship on the same document.
   * Reuse the fetched bytes to check the original binding, without another request. */
  async checkRetainedMethods(
    pending: Pending,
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
    pending: Pending,
    refused: (
      answer: RootResolution["authority"],
      entry?: AcceptedRoot,
      newerReply?: (issuer: Iri) => boolean,
    ) => boolean,
    invalidate?: (
      changed: (
        result: RootResolution,
        entry: AcceptedRoot,
      ) => "method-changed" | "route-changed" | undefined,
    ) => void,
  ): void {
    if (pending.stale) return;
    const steps = (answer: RootResolution) =>
      [...answer.authority.path, ...(answer.identity?.path ?? [])].filter(
        ({ kind, says }) => kind === "document" && says !== "unreachable",
      );
    const documents = pending.documents;
    // Serving an unexpired reply again at the issuer's authenticated HTTPS address reaffirms it.
    const { replies, party } = pending;
    const changed = (result: RootResolution, entry?: AcceptedRoot, other?: Pending) => {
      const { path, question } = result.authority;
      const edited = steps(result).some(({ at, evidence }) => {
        const next = documents.get(documentAddress(at));
        return (
          next &&
          next.digest !== evidence &&
          (other?.documents.get(documentAddress(at))?.read ?? 0) < next.read
        );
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
      const newerReply = (issuer: Iri) =>
        (other?.replies.get(issuer)?.read ?? 0) > (replies.get(issuer)?.read ?? 0);
      if (
        refused(result.authority, entry, newerReply) ||
        (question?.party === party &&
          path.some(
            ({ says, at, evidence }) =>
              (says === "authorized" || says === "delegates" || says === "contradictory") &&
              evidence &&
              !newerReply(at) &&
              replies.get(at)?.served?.includes(evidence) === false,
          ))
      )
        return "route-changed" as const;
    };
    // Keep each observation only for lookups already in flight.
    for (const other of this.#pending) {
      if (other === pending || other.stale) continue;
      other.observed.push(
        ({ resolution, entry }) =>
          this.#supersedes(pending, other) || !!changed(resolution, entry, other),
      );
    }
    for (const [name, entry] of this.#entries)
      if (changed(entry.found.resolution, entry.found.entry)) this.#entries.delete(name);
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
    const { found, verifiedAt, until, askAgainAt } = entry;
    return { found, verifiedAt, until, fresh: instantBefore(at, askAgainAt) };
  }

  begin(names: EntryNames, party: Iri): Pending {
    const pending: Pending = {
      names,
      party,
      stale: false,
      documents: new Map(),
      replies: new Map(),
      routes: [],
      methods: new Map(),
      observed: [],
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
    if (pending.stale || !resolution.expires || resolution.verdict === "ask-principal") return;
    const { names } = pending;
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
