// AUTHORED-BY Codex GPT-6.2 Sol
import { instantBefore, instantClockTick } from "../core/schema.js";
import type { EvidenceLedger, LedgerEntry, LedgerHead } from "../store/ledger.js";

/** How long something keeps an entry: until `start` at the earliest, or while it is held. */
export interface Keep {
  readonly start: number;
  readonly held: boolean;
}

export const later = (a: Keep, b: Keep | undefined): Keep =>
  b ? { start: Math.max(a.start, b.start), held: a.held || b.held } : a;

const IN_EFFECT: Keep = { start: Number.NEGATIVE_INFINITY, held: true };

export type AgreementState =
  | { status: "in-effect" }
  | { status: "pending"; acceptDigest: string }
  | { status: "replaced"; by: string; at: string }
  | { status: "ended"; how: string; at: string }
  | { status: "expired" | "void"; at: string };

interface FormedAgreement {
  readonly expiresAt?: string;
  state: AgreementState;
  /** An end that was recorded before the agreement was settled or replaced. */
  end?: Extract<AgreementState, { status: "ended" }>;
  readonly conversation: string | undefined;
  readonly termsDigest: string | undefined;
  readonly purpose: string | undefined;
  /** The entry that records the formation. */
  readonly seq: number;
  readonly id: string;
  readonly offeror?: string;
  readonly acceptor?: string;
  readonly commitmentsVersion?: unknown;
  readonly replaces?: unknown;
}

/** Every agreement with the same name: one id, or the digest of terms that several can share. */
interface NamedAgreements {
  readonly keep: Keep;
  /** The first formation among them. */
  readonly seq: number;
  /** The conversation it was formed in, when there is only one. */
  readonly conversation: string | undefined;
}

/** The agreements the entries show, found by id, by the digest of their terms, or by conversation. */
export class RecordedAgreements {
  readonly #formed = new Map<string, NamedAgreements>();
  readonly #names = new Map<string, FormedAgreement[]>();
  readonly #pending = new Map<
    FormedAgreement,
    { members: FormedAgreement[]; named: FormedAgreement[]; acceptDigest: string }
  >();
  readonly #byConversation = new Map<string, Keep>();
  readonly #conversations = new Map<string, FormedAgreement[]>();
  readonly #referred = new Map<string, { keep: Keep; seq: number }>();
  #at?: string;
  #head?: LedgerHead;
  #first?: string;

  constructor(entries: readonly LedgerEntry[], at = entries.at(-1)?.at) {
    this.extend(entries, at);
  }

  /** Advance a fold that reads a record in ledger order. */
  append(entry: LedgerEntry): void {
    this.extend([entry], entry.at);
  }

  hasFormation(conversation: string): boolean {
    return this.#conversations.has(conversation);
  }

  inEffect(conversation: string, at: string): { purpose?: string } | undefined {
    return this.#conversations
      .get(conversation)
      ?.findLast((agreement) => this.#state(agreement, at).status === "in-effect");
  }

  /** Only the fold is reused. Expiry is evaluated at the time of each step. */
  read(ledger: EvidenceLedger, at: string): RecordedAgreements {
    if (ledger.readUpdates) {
      const { entries, reset } = ledger.readUpdates(this.#head);
      const fold = reset ? new RecordedAgreements([]) : this;
      fold.extend(entries, at);
      return fold;
    }
    const entries = ledger.entries();
    const index = this.#head && entries[0] ? this.#head.seq - entries[0].seq : -1;
    if (this.#first !== entries[0]?.hash || entries[index]?.hash !== this.#head?.hash)
      return new RecordedAgreements(entries, at);
    this.extend(entries.slice(index + 1), at);
    return this;
  }

  private extend(entries: readonly LedgerEntry[], at?: string) {
    if (entries.length || at !== this.#at) this.#formed.clear();
    this.#at = at;
    this.#first ??= entries[0]?.hash;
    this.#head = entries.at(-1) ?? this.#head;
    for (const { at, seq, record } of entries) {
      if (record.producer === "core") continue;
      for (const [name, start] of keptAgreementEnds(record))
        this.#referred.set(name, { keep: { start, held: false }, seq });
      const { agreement: name, conversation: value } = record;
      const conversation = typeof value === "string" ? value : undefined;
      if (record.type === "agreement" && typeof record.id === "string") {
        const { id, termsDigest: terms } = record;
        const termsDigest = typeof terms === "string" ? terms : undefined;
        const purpose = (record.terms as { purpose?: unknown } | undefined)?.purpose;
        const formed: FormedAgreement = {
          id,
          conversation,
          termsDigest,
          purpose: typeof purpose === "string" ? purpose : undefined,
          offeror: (record.offeror as { onBehalfOf?: string } | undefined)?.onBehalfOf,
          acceptor: (record.acceptor as { onBehalfOf?: string } | undefined)?.onBehalfOf,
          commitmentsVersion: record.commitmentsVersion,
          replaces: (record.terms as { replaces?: unknown } | undefined)?.replaces,
          seq,
          state: { status: "in-effect" },
          ...(typeof record.expiresAt === "string" ? { expiresAt: record.expiresAt } : {}),
        };
        if (conversation !== undefined) {
          const group = this.#conversations.get(conversation) ?? [];
          group.push(formed);
          this.#conversations.set(conversation, group);
        }
        for (const key of new Set([id, termsDigest])) {
          if (!key) continue;
          const group = this.#names.get(key) ?? [];
          group.push(formed);
          this.#names.set(key, group);
        }
        continue;
      }
      if (typeof name !== "string") continue;
      const ended = { start: time(Date.parse(at)), held: false };
      const formed = this.#names
        .get(name)
        ?.findLast((a) => a.id === name && a.conversation === conversation);
      if (record.type === "agreement-pending" || record.type === "agreement-settled") {
        if (!formed?.termsDigest || !Array.isArray(record.replaces)) continue;
        const effective = record.type === "agreement-settled" ? String(record.effectiveAt) : at;
        const pending = this.#pending.get(formed);
        // A receipt settles the original selection, even if another agreement has
        // since been formed with the same terms or a member's time has passed.
        const named =
          pending && record.type === "agreement-settled"
            ? pending.named
            : record.replaces
                .flatMap((digest) => this.#names.get(String(digest)) ?? [])
                .filter(
                  (old) =>
                    old !== formed &&
                    (!Array.isArray(record.replacedConversations) ||
                      record.replacedConversations.includes(old.conversation)),
                );
        const prior =
          pending && record.type === "agreement-settled"
            ? pending.members.filter((old) => old !== formed)
            : named.filter((old) => {
                const status = this.#state(old, effective).status;
                return status === "in-effect" || status === "pending";
              });
        if (record.type === "agreement-pending") {
          if (typeof record.acceptDigest !== "string") continue;
          // Keep previously replaced predecessors for the successor link, without
          // putting them back into effect if this acceptance is refused.
          const change = { members: [formed, ...prior], named, acceptDigest: record.acceptDigest };
          for (const member of change.members) this.#pending.set(member, change);
          continue;
        }
        // A resolution naming both sides of a lost receipt points to the agreed successor.
        const successors = new Set(prior.map((a) => a.termsDigest));
        for (const old of named)
          if (old.state.status === "replaced" && successors.has(old.state.by))
            old.state = { ...old.state, by: formed.termsDigest };
        for (const member of [formed, ...prior]) this.#clearPending(member);
        for (const old of prior)
          old.state = record.nothingFurtherDue
            ? { status: "ended", how: "nothing-further-due", at: effective }
            : { status: "replaced", by: formed.termsDigest, at: effective };
        if (record.nothingFurtherDue)
          formed.state = { status: "ended", how: "nothing-further-due", at: effective };
      } else if (record.type === "agreement-voided" || record.type === "agreement-ended") {
        if (formed) {
          const wasPending = this.#pending.has(formed);
          if (record.type === "agreement-voided") this.#clearPending(formed);
          // The settlement still decides which agreement was made, so the end is kept beside it.
          else if (
            (wasPending || ("at" in formed.state && instantBefore(at, formed.state.at))) &&
            !formed.end &&
            (!formed.expiresAt || instantBefore(at, formed.expiresAt))
          )
            formed.end = { status: "ended", how: String(record.condition), at };
          for (const member of this.#names.get(name) ?? [])
            if (
              member.id === name &&
              member.conversation === conversation &&
              (this.#state(member, at).status === "in-effect" ||
                (member === formed &&
                  record.type === "agreement-voided" &&
                  (wasPending || formed.commitmentsVersion === "0.2")))
            )
              member.state =
                record.type === "agreement-voided"
                  ? { status: "void", at }
                  : { status: "ended", how: String(record.condition), at };
        } else {
          this.#referred.set(name, { keep: ended, seq });
          if (conversation !== undefined) this.#extendConversation(conversation, ended);
        }
      } else if (record.type === "agreement-transition") {
        const over = ["void", "ended", "replaced"].includes(String(record.status));
        this.#referred.set(name, { keep: over ? ended : IN_EFFECT, seq });
      }
    }
  }

  /** A count limit can only prune a prefix before the first held formation. */
  firstHeldFormation02(): number {
    let first = Infinity;
    for (const group of this.#conversations.values())
      for (const a of group)
        if (a.commitmentsVersion === "0.2" && this.#keep(a).held) first = Math.min(first, a.seq);
    return first;
  }

  /** The parties and the version come from the formation, even after compaction. */
  between(digest: string, localParty: string, peer: string) {
    return (this.#names.get(digest) ?? [])
      .filter(
        (a) =>
          a.termsDigest === digest &&
          a.conversation &&
          ((a.offeror === localParty && a.acceptor === peer) ||
            (a.offeror === peer && a.acceptor === localParty)),
      )
      .map((a) => ({
        conversation: a.conversation!,
        version: a.commitmentsVersion,
        state: this.#state(a),
        replaces: a.replaces,
        acceptance: this.#pending.get(a)?.members[0] === a,
      }));
  }

  pendingConversations() {
    return new Set(
      [...this.#pending.keys()].flatMap((a) => (a.conversation ? [a.conversation] : [])),
    );
  }

  #clearPending(member: FormedAgreement) {
    const change = this.#pending.get(member);
    if (change)
      for (const old of change.members)
        if (this.#pending.get(old) === change) this.#pending.delete(old);
  }

  #state(formed: FormedAgreement, at = this.#at): AgreementState {
    const pending = this.#pending.get(formed);
    if (pending) return { status: "pending", acceptDigest: pending.acceptDigest };
    const { state, end, expiresAt } = formed;
    if (state.status === "void") return state;
    const over = expiresAt && at && !instantBefore(at, expiresAt);
    // The first end counts. A replacement that settles later still names the successor.
    let first: Extract<AgreementState, { at: string }> | undefined =
      "at" in state ? state : undefined;
    for (const other of [end, over ? { status: "expired" as const, at: expiresAt } : undefined])
      if (other && (!first || instantBefore(other.at, first.at))) first = other;
    return first ?? state;
  }

  state(name: string, conversation?: string): AgreementState | undefined {
    const group = this.#names.get(name);
    const match =
      conversation === undefined
        ? group?.length === 1
          ? group[0]
          : undefined
        : group?.findLast((a) => a.conversation === conversation);
    return match && this.#state(match);
  }

  /** Whether its own terms or a recorded end have ended it, also while its settlement is pending. */
  pastEnd(name: string, conversation: string): boolean {
    const formed = this.#names.get(name)?.findLast((a) => a.conversation === conversation);
    return (
      !!formed?.end ||
      (!!formed?.expiresAt && !!this.#at && !instantBefore(this.#at, formed.expiresAt))
    );
  }

  #keep(formed: FormedAgreement): Keep {
    const state = this.#state(formed);
    return "at" in state ? { start: time(instantClockTick(state.at)), held: false } : IN_EFFECT;
  }

  #extendConversation(conversation: string, keep: Keep): void {
    this.#byConversation.set(conversation, later(keep, this.#byConversation.get(conversation)));
  }

  /** The formed agreements a name stands for. */
  formed(name: string): NamedAgreements | undefined {
    const saved = this.#formed.get(name);
    if (saved) return saved;
    const group = this.#names.get(name);
    const first = group?.[0];
    if (!first) return undefined;
    const summary = {
      keep: group.reduce<Keep>((keep, a) => later(keep, this.#keep(a)), {
        start: -Infinity,
        held: false,
      }),
      seq: first.seq,
      conversation: group.length === 1 ? first.conversation : undefined,
    };
    this.#formed.set(name, summary);
    return summary;
  }

  /** What naming this agreement does to an entry. One that can't be resolved is in effect. */
  keep(name: string): Keep {
    const formed = this.formed(name)?.keep;
    const referred = this.#referred.get(name)?.keep;
    return formed ? later(formed, referred) : (referred ?? IN_EFFECT);
  }

  inConversation(conversation: string): Keep | undefined {
    let keep = this.#byConversation.get(conversation);
    for (const a of this.#conversations.get(conversation) ?? []) keep = later(this.#keep(a), keep);
    return keep;
  }

  /** When the agreement ended, if it has and its formation or end is at or before `seq`. */
  endedWithin(name: string, seq: number): number | undefined {
    const shown = [this.formed(name), this.#referred.get(name)];
    if (!shown.some((one) => one && one.seq <= seq)) return undefined;
    const { start, held } = this.keep(name);
    return held ? undefined : start;
  }
}

/** The ends a checkpoint carries for agreements that only the removed entries described. */
function keptAgreementEnds({ type, endedAgreements }: LedgerEntry["record"]): [string, number][] {
  if (type !== "ledger-checkpoint" || !endedAgreements || typeof endedAgreements !== "object")
    return [];
  return Object.entries(endedAgreements).map(([name, at]) => [name, time(Date.parse(String(at)))]);
}

/** An unreadable time can't be shown to have passed. */
export const time = (value: number) => (Number.isNaN(value) ? Number.POSITIVE_INFINITY : value);

/** Unknown names have no formation in the holder's record. */
export function agreementState(
  entries: readonly LedgerEntry[],
  digest: string,
  at: string,
  conversation?: string,
): AgreementState | undefined {
  return new RecordedAgreements(entries, at).state(digest, conversation);
}
