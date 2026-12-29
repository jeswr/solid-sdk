// AUTHORED-BY Codex GPT-6.2 Sol
import { instantBefore, instantClockTick } from "../core/schema.js";
import type { LedgerEntry } from "../store/ledger.js";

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
  readonly conversation: string | undefined;
  readonly termsDigest: string | undefined;
  /** The entry that records the formation. */
  readonly seq: number;
  keep: Keep;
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
  readonly #states = new Map<string, AgreementState>();
  readonly #formed = new Map<string, NamedAgreements>();
  readonly #byConversation = new Map<string, Keep>();
  /** Agreements with no formation in the entries, by the name the entries use. */
  readonly #referred = new Map<string, { keep: Keep; seq: number }>();

  constructor(entries: readonly LedgerEntry[], at = entries.at(-1)?.at) {
    const now = at;
    const byDigest = new Map<string, FormedAgreement[]>();
    const pending = new Map<string, { members: FormedAgreement[]; acceptDigest: string }>();
    // An agreement's id comes from its offer, so an offeror can form two with one id. Each is
    // told apart by its conversation, and an end counts for the one it names.
    const agreements = new Map<string, Map<string | undefined, FormedAgreement>>();
    for (const { at, seq, record } of entries) {
      if (record.producer === "core") continue;
      // Every checkpoint counts, because a removal can stop before the last of its segments.
      for (const [name, start] of keptAgreementEnds(record))
        this.#referred.set(name, { keep: { start, held: false }, seq });
      const { agreement: name, conversation: value } = record;
      const conversation = typeof value === "string" ? value : undefined;
      if (record.type === "agreement" && typeof record.id === "string") {
        const { id, termsDigest: terms } = record;
        const termsDigest = typeof terms === "string" ? terms : undefined;
        const same = agreements.get(id) ?? new Map<string | undefined, FormedAgreement>();
        const formed: FormedAgreement = {
          conversation,
          termsDigest,
          seq,
          keep: IN_EFFECT,
          state: { status: "in-effect" },
          ...(typeof record.expiresAt === "string" ? { expiresAt: record.expiresAt } : {}),
        };
        same.set(conversation, formed);
        if (termsDigest) {
          const group = byDigest.get(termsDigest) ?? [];
          group.push(formed);
          byDigest.set(termsDigest, group);
        }
        agreements.set(id, same);
        continue;
      }
      if (typeof name !== "string") continue;
      const ended = { start: time(Date.parse(at)), held: false };
      if (record.type === "agreement-pending" || record.type === "agreement-settled") {
        const next = agreements.get(name)?.get(conversation);
        if (!next?.termsDigest || !Array.isArray(record.replaces)) continue;
        const prior = record.replaces.flatMap((digest) => byDigest.get(String(digest)) ?? []);
        if (record.type === "agreement-pending") {
          if (typeof record.acceptDigest === "string")
            pending.set(name, { members: [next, ...prior], acceptDigest: record.acceptDigest });
          continue;
        }
        // A later offer naming both digests resolves the earlier change. Its old terms
        // may already have been replaced on this side when the earlier receipt was lost.
        const effective = String(record.effectiveAt);
        for (const old of prior) {
          old.state = record.nothingFurtherDue
            ? { status: "ended", how: "nothing-further-due", at: effective }
            : { status: "replaced", by: next.termsDigest, at: effective };
          old.keep = { start: time(Date.parse(effective)), held: false };
        }
        if (record.nothingFurtherDue) {
          next.state = { status: "ended", how: "nothing-further-due", at: effective };
          next.keep = { start: time(Date.parse(effective)), held: false };
        }
        for (const [id, change] of pending)
          if (id === name || change.members.some((member) => prior.includes(member)))
            pending.delete(id);
      } else if (record.type === "agreement-voided" || record.type === "agreement-ended") {
        const formed = agreements.get(name)?.get(conversation);
        if (formed) {
          if (record.type === "agreement-voided") pending.delete(name);
          if (formed.keep.held) {
            formed.state =
              record.type === "agreement-voided"
                ? { status: "void", at }
                : { status: "ended", how: String(record.condition), at };
          }
          formed.keep = formed.keep.held ? ended : later(formed.keep, ended);
        } else {
          this.#referred.set(name, { keep: ended, seq });
          // Its formation may have been removed already, so the end counts for itself.
          if (conversation !== undefined) this.#extendConversation(conversation, ended);
        }
      } else if (record.type === "agreement-transition") {
        // Only its own service writes these, about agreements it coordinates. They never end
        // an agreement this record shows being formed.
        const over = ["void", "ended", "replaced"].includes(String(record.status));
        this.#referred.set(name, { keep: over ? ended : IN_EFFECT, seq });
      }
    }
    for (const { members, acceptDigest } of pending.values())
      for (const member of members) {
        member.state = { status: "pending", acceptDigest };
        member.keep = IN_EFFECT;
      }
    for (const [id, same] of agreements)
      for (const formed of same.values()) {
        if (
          formed.expiresAt &&
          formed.state.status === "in-effect" &&
          now &&
          !instantBefore(now, formed.expiresAt)
        ) {
          formed.state = { status: "expired", at: formed.expiresAt };
          formed.keep = { start: time(instantClockTick(formed.expiresAt)), held: false };
        }
        this.#add(id, formed);
        if (formed.termsDigest !== undefined) this.#add(formed.termsDigest, formed);
        if (formed.conversation !== undefined)
          this.#extendConversation(formed.conversation, formed.keep);
      }
  }

  state(name: string): AgreementState | undefined {
    return this.#states.get(name);
  }

  #add(name: string, { keep, seq, conversation, state }: FormedAgreement): void {
    this.#states.set(name, state);
    const same = this.#formed.get(name);
    this.#formed.set(
      name,
      same
        ? {
            keep: later(same.keep, keep),
            seq: Math.min(same.seq, seq),
            conversation: undefined,
          }
        : { keep, seq, conversation },
    );
  }

  #extendConversation(conversation: string, keep: Keep): void {
    this.#byConversation.set(conversation, later(keep, this.#byConversation.get(conversation)));
  }

  /** The formed agreements a name stands for. */
  formed(name: string): NamedAgreements | undefined {
    return this.#formed.get(name);
  }

  /** What naming this agreement does to an entry. One that can't be resolved is in effect. */
  keep(name: string): Keep {
    const formed = this.#formed.get(name)?.keep;
    const referred = this.#referred.get(name)?.keep;
    return formed ? later(formed, referred) : (referred ?? IN_EFFECT);
  }

  inConversation(conversation: string): Keep | undefined {
    return this.#byConversation.get(conversation);
  }

  /** When the agreement ended, if it has and its formation or end is at or before `seq`. */
  endedWithin(name: string, seq: number): number | undefined {
    const shown = [this.#formed.get(name), this.#referred.get(name)];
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
): AgreementState | undefined {
  return new RecordedAgreements(entries, at).state(digest);
}
