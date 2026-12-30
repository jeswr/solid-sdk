// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 4)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
/**
 * Trust as a lookup, not one stored list (trust suite `register-chain`). A question goes
 * first to the principal's own list (scoped by task or claim type; it can also block), then
 * to a root the principal accepts, which delegates to the register that answers for that
 * kind of party. Every answer carries the path that produced it, when it was checked and
 * when it expires.
 *
 * CORE-K-3: a block in the own list prevails over everything else, in every mode and for
 * sources as well as recipients. It is read before the trust store's source rules, a root, a
 * register (local or from admitted signed answers), a retained registration or a presented
 * federation chain. A direct block records only the own-list step. A block on an authority
 * route is recorded where the lookup would have relied on that route.
 *
 * The own list for sources is the local trust store's source-authority rules, so the gate and
 * the pilot's domain handlers read the same rules. Roots and registers here are synthetic
 * in-memory fixtures.
 */
import { isSafeAbsoluteIri } from "@jeswr/model-runtime";
import { isIri } from "../core/canonical.js";
import { instantAtOrBefore, instantBefore } from "../core/schema.js";
import type { Iri, SourceAuthorityAssessment } from "../core/types.js";
import type { PinnedKey, SourceAuthorityRule, TrustStore } from "../mechanisms/trust.js";

export type PathKind = "own-list" | "root" | "register" | "federation" | "international";

export interface PathStep {
  /** Who was consulted, by display name. */
  readonly at: string;
  readonly kind: PathKind;
  readonly says: string;
}

export type ResolutionOutcome = "accepted" | "not-accepted" | "blocked" | "no-route" | "unresolved";

export type SourceLookup = Parameters<TrustStore["assessSource"]>[0];
/**
 * A source question with the purpose the receiver would rely on the claim for: an agreement's
 * purpose before the message's own. Absent when the caller relies for no stated purpose; a
 * resolver whose authority is scoped to a purpose must then treat it as not covered.
 */
export type SourceQuery = SourceLookup & { readonly purpose?: Iri };
export type StatementKey = { key: PinnedKey; resolution: Resolution };
export type SourceAssessor = (input: SourceLookup) => SourceAuthorityAssessment;

/** Validate host-supplied authority identities without changing the spelling used by the own list. */
export function isAuthorityIri(value: unknown): value is Iri {
  // The URL parser permits stray percent signs in paths and opaque identifiers.
  return isSafeAbsoluteIri(value) && isIri(value) && !/%(?![0-9a-f]{2})/i.test(value);
}

/** Apply the own-list veto to a caller whose authority policy uses only scoped local rules. */
export function assessSourceAuthority(
  input: SourceLookup,
  trust: TrustStore,
  resolver?: TrustResolver,
): { assessment: SourceAuthorityAssessment; resolution?: Resolution } {
  const resolution = resolver?.resolveBlock({
    party: input.source,
    at: input.at,
    question: `Is ${input.source} an authority for ${input.claimType} claims?`,
  });
  if (!resolution) return { assessment: trust.assessSource(input) };
  return {
    assessment: {
      type: "source-authority",
      evaluator: input.evaluator,
      source: input.source,
      claimType: input.claimType,
      ...(input.subject ? { subject: input.subject } : {}),
      at: input.at,
      outcome: "not-accepted",
      reason: "the principal blocked this source",
    },
    resolution,
  };
}

export interface Resolution {
  readonly question: string;
  readonly path: readonly PathStep[];
  readonly answer: string;
  readonly outcome: ResolutionOutcome;
  readonly checkedAt: string;
  readonly expires?: string;
  /** Supporting parties whose authority an accepted answer depends on. */
  readonly authorities?: readonly Iri[];
  /** The rule or register entry the answer rests on. */
  readonly rule?: { readonly id: string; readonly version?: string };
}

/** An entry the principal chose: accepted (or blocked) for named tasks. */
export interface OwnListEntry {
  readonly party: Iri;
  /** Operation ids this party is accepted as a recipient for. */
  readonly tasks: readonly Iri[];
  readonly block?: boolean;
  readonly note?: string;
  readonly expiresAt?: string;
}

/**
 * CORE-K-3 / TF-2: the own-list entry that blocks `party` at `at`, if any. A block with
 * `expiresAt` lapses at that instant (exclusive, like the own list's other entries). A time or
 * an expiry that does not parse keeps the block (fail closed). Without `at`, every block
 * counts, so a caller that cannot know the time of use never drops one.
 */
export function ownListBlock(
  ownList: readonly OwnListEntry[] | undefined,
  party: string,
  at?: string,
): OwnListEntry | undefined {
  return (ownList ?? []).find(
    (entry) =>
      entry.party === party &&
      entry.block === true &&
      // Exact instants (sub-millisecond precision); invalid either side keeps the block.
      !(
        entry.expiresAt !== undefined &&
        at !== undefined &&
        instantAtOrBefore(entry.expiresAt, at)
      ),
  );
}

/**
 * The own-list entries that may grant anything: no block entry, and no entry for a party that
 * a live block covers at `at` (CORE-K-3). Pins and retained registrations are built from this,
 * so a block listed after an accepting entry still removes the party.
 */
export function unblockedEntries<T extends OwnListEntry>(
  ownList: readonly T[] | undefined,
  at?: string,
): T[] {
  return (ownList ?? []).filter(
    (entry) => entry.block !== true && !ownListBlock(ownList, entry.party, at),
  );
}

export interface RegisterEntry {
  readonly party: Iri;
  /** Operation or regulated-role IDs authorized by the register. */
  readonly authorizedFor: readonly Iri[];
  /** Kinds of claim the register says the party is an authority for (`x.*` prefixes allowed). */
  readonly claimTypes?: readonly string[];
  readonly status: "authorized" | "suspended" | "withdrawn";
  readonly id: string;
  readonly expiresAt?: string;
}

export interface Register {
  readonly id: Iri;
  readonly name: string;
  /** The kind of party it answers for, in plain words ("lenders"). */
  readonly answersFor: string;
  readonly entries: readonly RegisterEntry[];
  /** How long one of its answers may be relied on. */
  readonly answerTtlMs: number;
}

export interface TrustRoot {
  readonly id: Iri;
  readonly name: string;
  readonly delegates: readonly Register[];
}

interface PinnedRegistration extends RegisterEntry {
  readonly expiresAt: string;
  readonly root?: Iri;
  readonly register?: Iri;
}

export type TrustBasis = OwnListEntry | RegisterEntry | SourceAuthorityRule;

export interface TrustResolverOptions {
  readonly traceLinked?: boolean;
  /** Display name of the principal whose list this is ("Sam"). */
  readonly principal: string;
  readonly trust: TrustStore;
  /** Principal entries for recipient acceptance and authority blocks. Defaults to an empty list. */
  readonly ownList?: readonly OwnListEntry[];
  readonly root?: TrustRoot;
  readonly name: (iri: string | undefined) => string;
  readonly ownListOnly?: boolean;
  /** Previously accepted register entries with a fixed expiry. Both authorities are required at use. */
  readonly pinnedRegistrations?: readonly PinnedRegistration[];
  /** Time at which the offline agent takes its registration snapshot. */
  readonly pinRegistrationsAt?: string;
  /**
   * Brief 31 §2.2: registers the root delegates to whose entries this agent takes only from
   * signed register answers it has admitted, never from a local table.
   */
  readonly answeredRegisters?: readonly Iri[];
}

/** One entry read from an admitted, signed register answer. */
export interface AnsweredEntry {
  readonly register: Iri;
  readonly entry: RegisterEntry;
  readonly signedAt: string;
  readonly validUntil?: string;
}

export class TrustResolver {
  private answers: () => readonly AnsweredEntry[] = () => [];
  private readonly traceEntries?: WeakMap<Resolution, TrustBasis>;
  private readonly pinnedRegistrations: readonly {
    entry: PinnedRegistration;
    provisionBlock?: Resolution;
  }[];
  constructor(private readonly opts: TrustResolverOptions) {
    if (opts.traceLinked) this.traceEntries = new WeakMap();
    this.pinnedRegistrations =
      opts.pinnedRegistrations?.map((entry) => ({ entry })) ?? this.snapshotRegistrations();
  }

  traceBasis(resolution: Resolution): { entry: TrustBasis; owner: string } | undefined {
    const entry = this.traceEntries?.get(resolution);
    return entry ? { entry, owner: this.opts.trust.data.owner } : undefined;
  }

  private traced(resolution: Resolution, entry: TrustBasis | undefined): Resolution {
    if (entry) this.traceEntries?.set(resolution, entry);
    return resolution;
  }

  /** The agent's runtime supplies the entries of the register answers its gate admitted. */
  bindAnswers(read: () => readonly AnsweredEntry[]): void {
    this.answers = read;
  }

  /** True when this agent reads at least one register from admitted answers. */
  get readsAnswers(): boolean {
    return (this.opts.answeredRegisters?.length ?? 0) > 0;
  }

  /** The root as this agent sees it: answered registers hold only admitted entries. */
  private delegates(root: TrustRoot, at: string): readonly Register[] {
    const answered = this.opts.answeredRegisters ?? [];
    if (!root.delegates.some((register) => answered.includes(register.id))) return root.delegates;
    const entries = this.answers();
    const now = Date.parse(at);
    return root.delegates.map((register) => {
      if (!answered.includes(register.id)) return register;
      const latest = new Map<string, AnsweredEntry[]>();
      for (const answer of entries) {
        const time = Date.parse(answer.signedAt);
        if (answer.register !== register.id || !Number.isFinite(time) || time > now) continue;
        const previous = latest.get(answer.entry.party);
        const previousTime = previous ? Date.parse(previous[0]!.signedAt) : -Infinity;
        if (time > previousTime) latest.set(answer.entry.party, [answer]);
        else if (time === previousTime) previous?.push(answer);
      }
      return {
        ...register,
        entries: [...latest.values()].flatMap((answers) => {
          const answer = answers[0]!;
          const expires = Math.min(
            Date.parse(answer.signedAt) + register.answerTtlMs,
            ...answers.map(({ validUntil }) =>
              validUntil === undefined ? Infinity : Date.parse(validUntil),
            ),
          );
          // A superseded answer cannot come back when its replacement expires.
          if (!Number.isFinite(expires)) return [];
          const same = answers.every(
            ({ entry }) =>
              entry.status === answer.entry.status &&
              JSON.stringify(entry.authorizedFor) === JSON.stringify(answer.entry.authorizedFor) &&
              JSON.stringify(entry.claimTypes) === JSON.stringify(answer.entry.claimTypes),
          );
          return [
            {
              ...answer.entry,
              status: same && now < expires ? answer.entry.status : "withdrawn",
              expiresAt: new Date(expires).toISOString(),
            },
          ];
        }),
      };
    });
  }
  get pinnedOnly(): boolean {
    return this.opts.ownListOnly === true;
  }

  private get ownListName(): string {
    return `${this.opts.principal}'s own list`;
  }

  knowsParty(iri: string): boolean {
    const { trust, ownList } = this.opts;
    return (
      ownList?.some((entry) => entry.party === iri) === true ||
      trust.data.keys.some(
        (key) => key.party === iri || (key.role === "party" && key.subject === iri),
      ) ||
      trust.data.sourceAuthority.some((rule) => rule.source === iri) ||
      this.pinnedRegistrations.some(({ entry }) => entry.party === iri) ||
      this.answers().some(({ entry }) => entry.party === iri)
    );
  }

  protected blockingEntry(party: Iri, at: string): OwnListEntry | undefined {
    return ownListBlock(this.opts.ownList, party, at);
  }

  /**
   * CORE-K-3: the principal's block of `party`, if a live entry of the own list blocks it
   * (see `ownListBlock`). A block is not scoped by task or claim type, and one blocking entry
   * prevails over any other entry for the same party. Subclasses that answer from elsewhere (a
   * presented federation chain) call this before their own answer.
   */
  protected blockedBy(party: Iri, question: string, at: string): Resolution | undefined {
    const entry = this.blockingEntry(party, at);
    if (!entry) return undefined;
    return this.traced(
      {
        question,
        path: [
          { at: this.ownListName, kind: "own-list", says: `${this.opts.name(party)} is blocked.` },
        ],
        answer: "Blocked.",
        outcome: "blocked",
        checkedAt: at,
      },
      entry,
    );
  }

  private routeBlock(
    party: Iri | undefined,
    label: string | undefined,
    role: "trust root" | "register",
    question: string,
    at: string,
  ): Resolution | undefined {
    if (!party) return undefined;
    const block = this.blockedBy(party, question, at);
    if (!block) return undefined;
    return this.traced(
      {
        ...block,
        path: [
          {
            at: this.ownListName,
            kind: "own-list",
            says: `The principal blocked ${label ?? this.opts.name(party)} as a ${role}.`,
          },
        ],
      },
      this.traceEntries?.get(block),
    );
  }

  private findRegistration(
    root: TrustRoot,
    at: string,
    question: string,
    path: PathStep[],
    matches: (entry: RegisterEntry) => boolean,
  ): { register: Register; entry: RegisterEntry; block?: Resolution } | undefined {
    const rootBlock = this.routeBlock(root.id, root.name, "trust root", question, at);
    if (rootBlock) path.push(...rootBlock.path);
    for (const register of this.delegates(root, at)) {
      const registerBlock = this.routeBlock(register.id, register.name, "register", question, at);
      if (registerBlock) path.push(...registerBlock.path);
      // Keep the original selection order. A veto can't expose a later registration.
      const entry = register.entries.find(matches);
      if (entry) return { register, entry, block: rootBlock ?? registerBlock };
    }
    return undefined;
  }

  private snapshotRegistrations() {
    const { root, pinRegistrationsAt: at } = this.opts;
    if (!root || !at) return [];
    const pins = unblockedEntries(this.opts.ownList, at);
    const question = "May I retain this registration for offline use?";
    const rootBlock = this.routeBlock(root.id, root.name, "trust root", question, at);
    return root.delegates.flatMap((register) => {
      const provisionBlock =
        rootBlock ?? this.routeBlock(register.id, register.name, "register", question, at);
      return register.entries.flatMap((entry) => {
        const pin = pins.find(({ party }) => party === entry.party);
        if (!pin?.expiresAt) return [];
        return [
          {
            entry: {
              ...entry,
              root: root.id,
              register: register.id,
              expiresAt: new Date(
                Math.min(Date.parse(pin.expiresAt), Date.parse(at) + register.answerTtlMs),
              ).toISOString(),
            },
            // Keep the refusal as a trace and a reservation of this route's position.
            provisionBlock,
          },
        ];
      });
    });
  }

  /**
   * CORE-K-3: the principal's block of exactly `party` (or an actor IRI the own list names
   * directly), for a check that does not go through `resolveRecipient`: an admission, a release
   * or a handler question. The caller passes the verified or selected binding; no other party
   * is looked up, so a block never spills over to a party that merely shares an actor.
   */
  resolveBlock(input: { party: Iri; at: string; question?: string }): Resolution | undefined {
    return this.blockedBy(
      input.party,
      input.question ?? `Is ${this.opts.name(input.party)} a party I can send this message to?`,
      input.at,
    );
  }

  /** Check the declared sender and the exact binding of the key that verified the envelope. */
  resolveSenderBlock(input: {
    actor?: Iri;
    party?: Iri;
    signedBy: { readonly kid: string; readonly subject: Iri; readonly party?: Iri };
    at: string;
  }): { party: Iri; resolution: Resolution } | undefined {
    const { actor, party, signedBy, at } = input;
    const question = `Is ${party ?? actor ?? "this sender"} allowed to send me this message?`;
    for (const identity of new Set([party, actor, signedBy.subject, signedBy.party])) {
      if (!identity) continue;
      const resolution = this.resolveBlock({ party: identity, at, question });
      if (resolution) return { party: identity, resolution };
    }
  }

  /** The current veto, if any, across the identities required for one reliance decision. */
  resolveAuthorityBlock(
    parties: Iterable<Iri | undefined>,
    at: string,
    question: (party: Iri) => string,
  ): Resolution | undefined {
    for (const party of parties) {
      if (!party) continue;
      const blocked = this.resolveBlock({ party, at, question: question(party) });
      if (blocked) return blocked;
    }
  }

  /**
   * CORE-K-3 for an outgoing address. With a party, the party is the selected binding and only
   * it (and the actor IRI itself) is checked. With an actor only (or an IRI that is a pinned
   * actor key's subject), the parties its pinned keys are bound to are the candidates: one
   * candidate is checked as the binding; with more than one candidate and any of them blocked,
   * the address is refused as ambiguous instead of guessing (outcome `unresolved`).
   */
  resolveAddressBlock(input: {
    party?: Iri;
    actor?: Iri;
    at: string;
    question?: string;
  }): Resolution | undefined {
    const keys = this.opts.trust.data.keys.filter((key) => key.role === "actor");
    let { party, actor } = input;
    if (party && !actor && keys.some((key) => key.subject === party)) {
      actor = party;
      party = undefined;
    }
    const label = party ?? actor;
    if (!label) return undefined;
    const question =
      input.question ?? `Is ${this.opts.name(label)} a party I can send this message to?`;
    for (const iri of [party, actor]) {
      const blocked = iri ? this.blockedBy(iri, question, input.at) : undefined;
      if (blocked) return blocked;
    }
    if (party || !actor) return undefined;
    const candidates = [
      ...new Set(keys.flatMap((key) => (key.subject === actor && key.party ? [key.party] : []))),
    ];
    const blockedEntry = candidates
      .map((candidate) => ownListBlock(this.opts.ownList, candidate, input.at))
      .find((entry) => entry !== undefined);
    if (!blockedEntry) return undefined;
    const [only] = candidates;
    if (candidates.length === 1 && only) return this.blockedBy(only, question, input.at);
    return this.traced(
      {
        question,
        path: [
          {
            at: this.ownListName,
            kind: "own-list",
            says: `${this.opts.name(actor)} is bound to more than one party and one of them is blocked; the address must name the party.`,
          },
        ],
        answer: "Ambiguous recipient.",
        outcome: "unresolved",
        checkedAt: input.at,
      },
      blockedEntry,
    );
  }

  /** TF-5: a register key can verify its sender's own statement in this message only. */
  statementKey(
    input: SourceQuery,
    sender: { subject: Iri; party?: Iri; kid: string },
  ): StatementKey | undefined {
    const { source, subject, at } = input;
    if (
      this.pinnedOnly ||
      !input.purpose ||
      !input.claimType ||
      sender.subject !== source ||
      (sender.party !== undefined && sender.party !== source) ||
      (subject !== undefined && subject !== source) ||
      !this.opts.trust.allowsKeyAt(sender.kid, at)
    )
      return undefined;
    const answer = this.registerStatement(input);
    if (
      answer?.key.kid === sender.kid &&
      answer.key.subject === source &&
      answer.resolution.outcome === "accepted" &&
      instantBefore(at, answer.resolution.expires)
    )
      return answer;
  }

  // Only resolvers with a verified register key can answer this question.
  protected registerStatement(_input: SourceQuery): StatementKey | undefined {
    return undefined;
  }

  protected hasSourceRule(input: SourceQuery): boolean {
    return this.opts.trust.hasSourceRule(input);
  }

  /**
   * Is `source` accepted for claims of `claimType` about `subject`? The own list first (the
   * trust store's scoped source rules); otherwise the root and the register it delegates to.
   */
  resolveSource(input: SourceQuery): Resolution {
    const { name } = this.opts;
    const question = `Is ${name(input.source)} an authority for ${input.claimType} claims${
      input.subject ? ` about ${name(input.subject)}` : ""
    }?`;
    const blocked = this.blockedBy(input.source, question, input.at);
    if (blocked) return blocked;
    const a = this.opts.trust.assessSource(input);
    const local = this.hasSourceRule(input);
    if (local || a.outcome === "unresolved" || !this.opts.root || this.pinnedOnly) {
      const resolution: Resolution = {
        question,
        path: [
          {
            at: this.ownListName,
            kind: "own-list",
            says:
              a.outcome === "accepted"
                ? `${name(input.source)} is accepted for ${input.claimType}.`
                : (a.reason ?? "No rule recognises this source."),
          },
        ],
        answer:
          a.outcome === "accepted"
            ? `Accepted, for ${input.claimType} claims only.`
            : a.outcome === "unresolved"
              ? "Cannot tell."
              : `Not accepted for ${input.claimType}.`,
        outcome:
          this.pinnedOnly &&
          a.outcome === "not-accepted" &&
          !this.opts.trust.data.sourceAuthority.some((r) => r.source === input.source)
            ? "no-route"
            : a.outcome,
        checkedAt: input.at,
        ...(a.rule ? { rule: a.rule } : {}),
      };
      if (!this.traceEntries) return resolution;
      const rule = a.rule;
      const entry =
        rule &&
        this.opts.trust.data.sourceAuthority.find(
          (candidate) =>
            candidate.id === rule.id &&
            candidate.version === rule.version &&
            candidate.source === input.source,
        );
      return this.traced(resolution, entry);
    }
    const path: PathStep[] = [
      {
        at: this.ownListName,
        kind: "own-list",
        says: `No entry for ${name(input.source)} for this kind of claim.`,
      },
    ];
    const root = this.opts.root;
    const matches = (types: readonly string[] | undefined) =>
      (types ?? []).some((t) =>
        t.endsWith(".*") ? input.claimType.startsWith(t.slice(0, -1)) : t === input.claimType,
      );
    const registration = this.findRegistration(
      root,
      input.at,
      question,
      path,
      (entry) => entry.party === input.source,
    );
    if (!registration) {
      path.push({
        at: root.name,
        kind: "root",
        says: `No register it delegates to lists ${name(input.source)}.`,
      });
      return {
        question,
        path,
        answer: "No register answers for this source.",
        outcome: "no-route",
        checkedAt: input.at,
      };
    }
    const { register, entry, block } = registration;
    const ok = entry.status === "authorized" && matches(entry.claimTypes);
    if (ok && block) return this.traced({ ...block, path }, this.traceEntries?.get(block));
    path.push({
      at: root.name,
      kind: "root",
      says: `${register.answersFor[0]?.toUpperCase()}${register.answersFor.slice(1)} are answered by the ${register.name}.`,
    });
    path.push({
      at: register.name,
      kind: "register",
      says: ok
        ? `${name(input.source)} is authorized; it is an authority for ${input.claimType}. Checked ${input.at}.`
        : `${name(input.source)} is ${entry.status}, but not an authority for ${input.claimType}. Checked ${input.at}.`,
    });
    return this.traced(
      {
        question,
        path,
        answer: ok
          ? `Accepted, for ${input.claimType} claims only.`
          : `Not accepted for ${input.claimType}.`,
        outcome: ok ? "accepted" : "not-accepted",
        checkedAt: input.at,
        expires:
          entry.expiresAt ?? new Date(Date.parse(input.at) + register.answerTtlMs).toISOString(),
        rule: { id: entry.id },
        ...(ok ? { authorities: [root.id, register.id] } : {}),
      },
      entry,
    );
  }

  /** Every source that a rule or a register entry of this agent names for a kind of claim. */
  sourcesNamedFor(claimType: string, at: string): Iri[] {
    const entries = [
      ...this.opts.trust.data.sourceAuthority,
      ...(this.opts.root && !this.pinnedOnly
        ? this.delegates(this.opts.root, at).flatMap((register) =>
            register.entries.map(({ party, claimTypes }) => ({ source: party, claimTypes })),
          )
        : []),
    ];
    return [
      ...new Set(
        entries
          .filter(({ claimTypes }) =>
            claimTypes?.some((t) =>
              t.endsWith(".*") ? claimType.startsWith(t.slice(0, -1)) : t === claimType,
            ),
          )
          .map(({ source }) => source),
      ),
    ];
  }

  /** May `party` take part in `task` (an operation id)? Own list, root, then register. */
  resolveRecipient(input: {
    party: Iri;
    task: Iri;
    taskLabel: string;
    at: string;
    registeredRole?: boolean;
    incoming?: boolean;
    /** What the recipient gets the message for, for a resolver whose authority depends on it. */
    purpose?: Iri;
  }): Resolution {
    const { name } = this.opts;
    const question = input.incoming
      ? `Is ${name(input.party)} allowed to send me a message for ${input.taskLabel}?`
      : `Is ${name(input.party)} a party I can send ${input.taskLabel} to?`;
    const blocked = this.blockedBy(input.party, question, input.at);
    if (blocked) return blocked;
    const path: PathStep[] = [];
    // A block entry is never an acceptance, also after it lapses.
    const own = (this.opts.ownList ?? []).find((e) => e.party === input.party && !e.block);
    if (
      !input.registeredRole &&
      own?.tasks.includes(input.task) &&
      (!this.pinnedOnly || !own.expiresAt || Date.parse(input.at) < Date.parse(own.expiresAt))
    ) {
      path.push({
        at: this.ownListName,
        kind: "own-list",
        says: `${name(input.party)} is accepted for ${input.taskLabel}.`,
      });
      return this.traced(
        {
          question,
          path,
          answer: `Accepted, for ${input.taskLabel} only.`,
          outcome: "accepted",
          checkedAt: input.at,
        },
        own,
      );
    }
    path.push({
      at: this.ownListName,
      kind: "own-list",
      says: own
        ? `${name(input.party)} is listed, but not for ${input.taskLabel}.`
        : `No entry for ${name(input.party)}.`,
    });
    if (input.registeredRole && this.pinnedOnly) {
      const retained = this.pinnedRegistrations.find(
        ({ entry }) => entry.party === input.party && entry.authorizedFor.includes(input.task),
      );
      if (!retained)
        return {
          question,
          path,
          answer: "There is no pinned registration for this role.",
          outcome: "no-route",
          checkedAt: input.at,
        };
      const { entry: registration, provisionBlock } = retained;
      const valid =
        registration.status === "authorized" &&
        Date.parse(input.at) < Date.parse(registration.expiresAt);
      if (valid) {
        const root = this.opts.root;
        const block =
          this.routeBlock(
            registration.root,
            root?.id === registration.root ? root?.name : undefined,
            "trust root",
            question,
            input.at,
          ) ??
          this.routeBlock(
            registration.register,
            root?.delegates.find(({ id }) => id === registration.register)?.name,
            "register",
            question,
            input.at,
          ) ??
          provisionBlock;
        if (block) {
          path.push(...block.path);
          return this.traced(
            {
              ...block,
              question,
              path,
              checkedAt: input.at,
              answer: "Retained registration blocked.",
            },
            this.traceEntries?.get(block),
          );
        }
        if (!isAuthorityIri(registration.root) || !isAuthorityIri(registration.register)) {
          path.push({
            at: this.ownListName,
            kind: "own-list",
            says: "The pin must identify both authorities before the principal's list can clear the route.",
          });
          return {
            question,
            path,
            answer: "Registration provenance unavailable.",
            outcome: "not-accepted",
            checkedAt: input.at,
          };
        }
      }
      path.push({
        at: this.ownListName,
        kind: "own-list",
        says: `The retained registration for ${input.taskLabel} is ${valid ? "current" : "unavailable"}.`,
      });
      return this.traced(
        {
          question,
          path,
          answer: valid ? `Accepted, for ${input.taskLabel} only.` : "Registration unavailable.",
          outcome: valid ? "accepted" : "not-accepted",
          checkedAt: input.at,
          expires: registration.expiresAt,
          rule: { id: registration.id },
          ...(valid && registration.root && registration.register
            ? { authorities: [registration.root, registration.register] }
            : {}),
        },
        registration,
      );
    }
    const root = this.pinnedOnly ? undefined : this.opts.root;
    if (!root) {
      return {
        question,
        path,
        answer: "No root to ask.",
        outcome: "no-route",
        checkedAt: input.at,
      };
    }
    const matches = (entry: RegisterEntry) =>
      entry.party === input.party &&
      (!input.registeredRole || entry.authorizedFor.includes(input.task));
    const registration = this.findRegistration(root, input.at, question, path, matches);
    if (!registration) {
      path.push({
        at: root.name,
        kind: "root",
        says: `No register it delegates to lists ${name(input.party)}.`,
      });
      return {
        question,
        path,
        answer: "No register answers for this party.",
        outcome: "no-route",
        checkedAt: input.at,
      };
    }
    const { register, entry, block } = registration;
    const ok =
      entry.status === "authorized" &&
      (!entry.expiresAt || Date.parse(input.at) < Date.parse(entry.expiresAt)) &&
      entry.authorizedFor.includes(input.task);
    if (ok && block) return this.traced({ ...block, path }, this.traceEntries?.get(block));
    path.push({
      at: root.name,
      kind: "root",
      says: `${register.answersFor[0]?.toUpperCase()}${register.answersFor.slice(1)} are answered by the ${register.name}.`,
    });
    const expires =
      entry.expiresAt ?? new Date(Date.parse(input.at) + register.answerTtlMs).toISOString();
    path.push({
      at: register.name,
      kind: "register",
      says:
        entry.status !== "authorized"
          ? `${name(input.party)} is ${entry.status}. Checked ${input.at}.`
          : ok
            ? `${name(input.party)} is authorized for ${input.taskLabel}. Checked ${input.at}.`
            : `${name(input.party)} is authorized, but not for ${input.taskLabel}. Checked ${input.at}.`,
    });
    return this.traced(
      {
        question,
        path,
        answer: ok ? `Accepted, for ${input.taskLabel} only.` : "Not accepted.",
        outcome: ok ? "accepted" : "not-accepted",
        checkedAt: input.at,
        expires,
        rule: { id: entry.id },
        ...(ok ? { authorities: [root.id, register.id] } : {}),
      },
      entry,
    );
  }
}
