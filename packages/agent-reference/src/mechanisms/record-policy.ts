// AUTHORED-BY Claude Opus 5.6
/**
 * The record policy of accountability profile `local-ledger`, version 0.2 (AC-4a).
 *
 * An agent that opts in publishes the policy in its description. This module builds and reads
 * the published policy, and works out from the record alone when the period of each entry ends
 * and what holds it past that time. The runtime can extend those periods for work that
 * still needs the record. Its state can never shorten a period shown by the record.
 *
 * Every rule here errs towards keeping an entry. An entry this module can't place in a
 * conversation is treated as belonging to each one it could belong to. An agreement with no
 * recorded end is in effect, and so is one the record names but doesn't show. A claim with no
 * recorded close is open.
 *
 * A peer chooses the ids of its messages, conversations and cases, so an id decides something
 * only where a gate wrote it in a member with that meaning. A string that happens to equal an
 * id decides nothing. The part of the agent that proposes actions can ask for entries too, and
 * those place, hold, close or end nothing.
 */
import { z } from "zod";
import type { LedgerEntry, LedgerHead } from "../store/ledger.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { recordKind } from "./record-kinds.js";

const DAY = 86_400_000;
/** The least period an agent under `local-ledger` 0.2 may state, in days. */
export const LEAST_RECORD_PERIOD_DAYS = 30;

/**
 * Whole days only. A month or a year has no fixed length, and a time part would let a period
 * of a few hours look like a stated one.
 */
const WHOLE_DAYS = /^P([1-9][0-9]{0,5})D$/;

function wholeDays(duration: string): number | undefined {
  const days = WHOLE_DAYS.exec(duration)?.[1];
  return days === undefined ? undefined : Number(days);
}

/** A stated duration in words, for a caption. */
export function durationWords(duration: string): string {
  const days = wholeDays(duration);
  return days === undefined ? duration : `${days} day${days === 1 ? "" : "s"}`;
}

const duration = z.string().regex(WHOLE_DAYS, "expected a duration in whole days, such as P30D");

const readers = z.tuple([
  z.strictObject({ reader: z.literal("principal"), entries: z.literal("every-entry") }),
  z.strictObject({
    reader: z.literal("operator"),
    entries: z.literal("every-entry"),
    purpose: z.literal("run-and-repair"),
  }),
  z.strictObject({ reader: z.literal("other-party"), entries: z.literal("witnessed-range") }),
  z.strictObject({ reader: z.literal("forum"), entries: z.literal("filed-claim") }),
]);

/** The policy as the description publishes it. The profile fixes all but the two durations. */
export const recordPolicySchema = z.strictObject({
  readers,
  period: duration.refine(
    (value) => (wholeDays(value) ?? 0) >= LEAST_RECORD_PERIOD_DAYS,
    `a record period is at least ${LEAST_RECORD_PERIOD_DAYS} days`,
  ),
  timeForClaims: z.union([
    z.strictObject({ given: z.literal(false) }),
    z.strictObject({ given: z.literal(true), duration }),
  ]),
  afterDeletion: z.literal("entry-unchanged"),
  endOfPeriod: z.literal("oldest-segments-removed"),
});

export type RecordPolicy = z.infer<typeof recordPolicySchema>;

/** What a host decides. Leave `timeForClaims` out when the domain profile states none. */
export interface RecordPolicyOptions {
  /** At least `P30D`, in whole days. */
  readonly period: string;
  /** How long after an exchange closes the domain profile lets a party bring a claim. */
  readonly timeForClaims?: string;
}

/** Build the policy to publish. Throws when the period is under the least the profile allows. */
export function buildRecordPolicy(options: RecordPolicyOptions): RecordPolicy {
  const parsed = recordPolicySchema.safeParse({
    readers: [
      { reader: "principal", entries: "every-entry" },
      { reader: "operator", entries: "every-entry", purpose: "run-and-repair" },
      { reader: "other-party", entries: "witnessed-range" },
      { reader: "forum", entries: "filed-claim" },
    ],
    period: options.period,
    timeForClaims:
      options.timeForClaims === undefined
        ? { given: false }
        : { given: true, duration: options.timeForClaims },
    afterDeletion: "entry-unchanged",
    endOfPeriod: "oldest-segments-removed",
  });
  if (!parsed.success)
    throw new RangeError(`Invalid record policy: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
}

/** The valid record policy an implementation description states, if it states one. */
export function publishedRecordPolicy(description: unknown): RecordPolicy | undefined {
  if (!description || typeof description !== "object" || !("recordPolicy" in description)) return;
  const parsed = recordPolicySchema.safeParse(description.recordPolicy);
  return parsed.success ? parsed.data : undefined;
}

/** A record policy as the record states it. */
interface StatedPolicy {
  /** The published value. Undefined when the statement that would show it can't be read. */
  readonly value?: unknown;
  readonly policy: RecordPolicy | "unreadable";
}

const stated = (value: unknown): StatedPolicy => {
  const parsed = recordPolicySchema.safeParse(value);
  return { value, policy: parsed.success ? parsed.data : "unreadable" };
};

/** An entry the core asked for. Its content is the core's, and only the gate adds to it. */
const fromCore = ({ producer }: LedgerEntry["record"]) => producer === "core";

/** The policy that the statement in an activation entry publishes, if it publishes one. */
function statedPolicy({ record }: LedgerEntry): StatedPolicy | undefined {
  if (record.type !== "implementation-statement" || fromCore(record)) return undefined;
  let description: unknown;
  try {
    ({ description } = decodeCompactPayload(String(record.jws)));
  } catch {
    return { policy: "unreadable" };
  }
  if (!description || typeof description !== "object" || !("recordPolicy" in description))
    return undefined;
  return stated(description.recordPolicy);
}

/** The policy in force at a kept point: the one it carries, or the one its activation states. */
function keptPolicy(checkpoint: LedgerEntry | undefined): StatedPolicy | undefined {
  if (!checkpoint) return undefined;
  const { recordPolicy, implementation } = checkpoint.record;
  if (recordPolicy !== undefined) return stated(recordPolicy);
  const activation = implementation as LedgerEntry | null | undefined;
  return activation?.record && statedPolicy(activation);
}

/**
 * The policy in force at the end of the entries. It stays in force until another is stated, so
 * a later statement without one changes nothing.
 */
export function policyInForce(
  entries: readonly LedgerEntry[],
  checkpoint?: LedgerEntry,
): StatedPolicy | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const own = statedPolicy(entries[i]!);
    if (own) return own;
  }
  return keptPolicy(checkpoint);
}

/**
 * Whether an activation entry's statement publishes a record policy, valid or not. One that
 * can't be decoded shows no policy, and count-based pruning did not depend on it before.
 */
export function activationStatesRecordPolicy(entry: LedgerEntry): boolean {
  return statedPolicy(entry)?.value !== undefined;
}

export interface EntryPeriod {
  readonly seq: number;
  /** When the period ends, in epoch milliseconds. Infinity when the record can't show an end. */
  readonly ends: number;
  /** What holds the entry, whatever its period says. */
  readonly heldBy?: "agreement" | "open-claim" | "activation";
  /** The entry should have named its conversation and does not, so it carries others on. */
  readonly unnamed?: true;
}

/** Kinds that name the message they came from by the id its sender gave it. */
const ITEM_ARRIVED = new Set(["item-received", "duplicate"]);
const CLOSING = new Set(["closed-locally", "closed-by-peer"]);
/**
 * Members whose value is a digest the gate computed over one message or action. Ids are not
 * here, because a sender chooses the ids of its messages.
 */
const DIGEST_LINKS = [
  "digest",
  "messageDigest",
  "actionDigest",
  "wireDigest",
  "requestDigest",
  "protectedObject",
  "originalDigest",
];
const DIGEST = /^sha-256:[0-9a-f]{64}$/;

/**
 * The conversation a gate wrote on an entry: its own `conversation` member, or the one on the
 * action it decided. A `conversation` anywhere else may be content that a peer supplied.
 */
function conversationOf({ conversation, action }: LedgerEntry["record"]): string | undefined {
  if (typeof conversation === "string") return conversation;
  const inner = (action as { conversation?: unknown } | null | undefined)?.conversation;
  return typeof inner === "string" ? inner : undefined;
}

function digestLinks(record: LedgerEntry["record"]): string[] {
  const { statement } = record as { statement?: { originalDigest?: unknown } };
  return [
    ...DIGEST_LINKS.map((key) => record[key]),
    // The gate builds the statement of a reading, which names what was read.
    record.type === "reading" ? statement?.originalDigest : undefined,
  ].filter((value): value is string => typeof value === "string" && DIGEST.test(value));
}

/**
 * The agreement an entry names, by its id or by the digest of its terms. The gate writes this
 * member only for an agreement in its own state, or one whose proofs it verified. A name
 * anywhere else in an entry may come from another party or from the core, and holds nothing.
 */
export function agreementNamedIn(record: LedgerEntry["record"]): string | undefined {
  return typeof record.agreement === "string" && !fromCore(record) ? record.agreement : undefined;
}

/** How long something keeps an entry: until `start` at the earliest, or while it is held. */
interface Keep {
  readonly start: number;
  readonly held: boolean;
}

const later = (a: Keep, b: Keep | undefined): Keep =>
  b ? { start: Math.max(a.start, b.start), held: a.held || b.held } : a;

const IN_EFFECT: Keep = { start: Number.NEGATIVE_INFINITY, held: true };

interface FormedAgreement {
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
class RecordedAgreements {
  readonly #formed = new Map<string, NamedAgreements>();
  readonly #byConversation = new Map<string, Keep>();
  /** Agreements with no formation in the entries, by the name the entries use. */
  readonly #referred = new Map<string, { keep: Keep; seq: number }>();

  constructor(entries: readonly LedgerEntry[]) {
    // An agreement's id comes from its offer, so an offeror can form two with one id. Each is
    // told apart by its conversation, and an end counts for the one it names.
    const agreements = new Map<string, Map<string | undefined, FormedAgreement>>();
    for (const { at, seq, record } of entries) {
      if (fromCore(record)) continue;
      // Every checkpoint counts, because a removal can stop before the last of its segments.
      for (const [name, start] of keptAgreementEnds(record))
        this.#referred.set(name, { keep: { start, held: false }, seq });
      const { agreement: name, conversation: value } = record;
      const conversation = typeof value === "string" ? value : undefined;
      if (record.type === "agreement" && typeof record.id === "string") {
        const { id, termsDigest: terms } = record;
        const termsDigest = typeof terms === "string" ? terms : undefined;
        const same = agreements.get(id) ?? new Map<string | undefined, FormedAgreement>();
        same.set(conversation, { conversation, termsDigest, seq, keep: IN_EFFECT });
        agreements.set(id, same);
        continue;
      }
      if (typeof name !== "string") continue;
      const ended = { start: time(Date.parse(at)), held: false };
      if (record.type === "agreement-voided" || record.type === "agreement-ended") {
        const formed = agreements.get(name)?.get(conversation);
        if (formed) formed.keep = formed.keep.held ? ended : later(formed.keep, ended);
        else {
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
    for (const [id, same] of agreements)
      for (const formed of same.values()) {
        this.#add(id, formed);
        if (formed.termsDigest !== undefined) this.#add(formed.termsDigest, formed);
        if (formed.conversation !== undefined)
          this.#extendConversation(formed.conversation, formed.keep);
      }
  }

  #add(name: string, { keep, seq, conversation }: FormedAgreement): void {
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
const time = (value: number) => (Number.isNaN(value) ? Number.POSITIVE_INFINITY : value);

/**
 * The ends of the agreements that an entry after one of the `points` still names, when the
 * formation or end is not after that point. Without them such an entry would name an agreement
 * that nothing shows to have ended, and would be held for good. `points` are oldest first.
 */
export function agreementEndsForKeptPoints(
  entries: readonly LedgerEntry[],
  points: readonly LedgerHead[],
): Record<string, string> {
  const agreements = new RecordedAgreements(entries);
  const lastNamed = new Map<string, number>();
  for (const { seq, record } of entries) {
    const name = agreementNamedIn(record);
    if (name !== undefined) lastNamed.set(name, seq);
  }
  const kept: [string, string][] = [];
  for (const [name, last] of lastNamed) {
    const point = points.findLast(({ seq }) => seq < last);
    const ended = point && agreements.endedWithin(name, point.seq);
    if (ended !== undefined)
      kept.push([name, Number.isFinite(ended) ? new Date(ended).toISOString() : "unreadable"]);
  }
  return Object.fromEntries(kept);
}

/** The agreements that hold entries now. A host ends one with `recordAgreementEnded`. */
export function agreementsInEffect(
  entries: readonly LedgerEntry[],
): { readonly agreement: string; readonly formed: boolean }[] {
  const agreements = new RecordedAgreements(entries);
  const formed = new Set<string>();
  const named = new Set<string>();
  for (const { record } of entries) {
    if (fromCore(record)) continue;
    if (record.type === "agreement" && typeof record.id === "string") formed.add(record.id);
    const name = agreementNamedIn(record);
    if (name !== undefined) named.add(name);
  }
  return [
    ...[...formed].map((agreement) => ({ agreement, formed: true })),
    // One that the entries show being formed is listed by its id.
    ...[...named]
      .filter((name) => !agreements.formed(name))
      .map((agreement) => ({ agreement, formed: false })),
  ].filter(({ agreement }) => agreements.keep(agreement).held);
}

export interface FiledRange {
  readonly case: string;
  readonly forum: string;
  /** The effect that filed the range. */
  readonly activity?: string;
  /** The range is the entries after `from`, up to and including `through`. */
  readonly from: number;
  readonly through: number;
}

/**
 * The ranges filed with a forum, less those whose claim the record shows as closed and those
 * whose filing the record shows was never made.
 */
export function openFiledRanges(entries: readonly LedgerEntry[]): FiledRange[] {
  const open = new Map<string, FiledRange[]>();
  for (const { seq, record } of entries) {
    if (fromCore(record)) continue;
    const claim = JSON.stringify([record.forum, record.case]);
    if (record.type === "record-range-filed") {
      const { from, through, activity } = record;
      const range = {
        case: String(record.case),
        forum: String(record.forum),
        ...(typeof activity === "string" ? { activity } : {}),
        // An unreadable bound widens the range to everything it could cover.
        from: Number.isSafeInteger(from) ? (from as number) : 0,
        through: Number.isSafeInteger(through) ? (through as number) : seq,
      };
      const filed = open.get(claim);
      if (filed) filed.push(range);
      else open.set(claim, [range]);
    } else if (record.type === "forum-claim-closed") {
      open.delete(claim);
    } else if (record.type === "record-range-released" && typeof record.activity === "string") {
      const rest = open.get(claim)?.filter(({ activity }) => activity !== record.activity) ?? [];
      if (rest.length) open.set(claim, rest);
      else open.delete(claim);
    }
  }
  return [...open.values()].flat();
}

/** Whether a sequence number is in one of the ranges. */
function coveredBy(ranges: readonly FiledRange[]): (seq: number) => boolean {
  const merged: { from: number; through: number }[] = [];
  for (const { from, through } of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && from <= last.through) last.through = Math.max(last.through, through);
    else merged.push({ from, through });
  }
  return (seq) => {
    let low = 0;
    let high = merged.length;
    // The last range that starts before `seq`.
    while (low < high) {
      const middle = (low + high) >> 1;
      if (merged[middle]!.from < seq) low = middle + 1;
      else high = middle;
    }
    return low > 0 && seq <= merged[low - 1]!.through;
  };
}

interface Span {
  readonly first: number;
  last: number;
  /** The time of the last entry shown to be in the conversation. */
  lastAt: number;
  closedAt?: number | undefined;
}

/**
 * The conversations each entry is shown to belong to: the one the gate wrote on it, those of
 * an entry about the same message or action, and that of an agreement it names.
 *
 * Two kinds of entry name a message by id alone. An id this agent gave to a message it sent is
 * its own. An id in what it received was chosen by the sender, who can use one again, so it
 * stands for the latest message received with it when the entry was written.
 *
 * `named` says which entries were written by an agent that names conversations. Only then is
 * the conversation on an entry the core asked for the gate's word, not the core's.
 */
function placeEntries(
  entries: readonly LedgerEntry[],
  agreements: RecordedAgreements,
  named: readonly boolean[],
): (readonly string[])[] {
  const byDigest = new Map<string, Set<string>>();
  const sent = new Map<string, string>();
  const received = new Map<string, string>();
  for (const { record } of entries) {
    const conversation = conversationOf(record);
    if (conversation === undefined || fromCore(record)) continue;
    if (record.type === "message-out" && typeof record.id === "string")
      sent.set(record.id, conversation);
    for (const digest of digestLinks(record)) {
      const same = byDigest.get(digest);
      if (same) same.add(conversation);
      else byDigest.set(digest, new Set([conversation]));
    }
  }
  const byMessage = ({ type, gate, messageId, message }: LedgerEntry["record"]) => {
    const id = gate === "outbound-gate" ? messageId : message;
    if (typeof id !== "string") return undefined;
    if (gate === "outbound-gate" || type === "item-released") return sent.get(id);
    return ITEM_ARRIVED.has(type) ? received.get(id) : undefined;
  };
  return entries.map(({ record }, index) => {
    if (fromCore(record))
      return named[index] && typeof record.conversation === "string" ? [record.conversation] : [];
    const own = conversationOf(record);
    if (record.type === "message-in" && own !== undefined && typeof record.id === "string")
      received.set(record.id, own);
    if (own === undefined && recordKind(record.type) === "none") return [];
    const placed = new Set(own === undefined ? [] : [own]);
    for (const digest of digestLinks(record))
      for (const conversation of byDigest.get(digest) ?? []) placed.add(conversation);
    const about = byMessage(record);
    if (about !== undefined) placed.add(about);
    // A duty names the agreement it comes from as its source, and an action as its basis.
    for (const name of [record.agreement, record.source, record.basis]) {
      const formed = typeof name === "string" ? agreements.formed(name) : undefined;
      if (formed?.conversation !== undefined) placed.add(formed.conversation);
    }
    return [...placed];
  });
}

/**
 * Whether an entry carries its conversation on, and whether it opens a closed one again, by what
 * the inbound gate decided about the message. The gate writes a message down before it decides,
 * so an entry about a message it refused can name a conversation that the message never got into.
 * The entry is kept as long as that conversation, but whoever sent the message can't make the
 * conversation last by it. Nor can an entry written while something was being examined.
 */
function messageEffects(entries: readonly LedgerEntry[]): {
  extendsConversation(record: LedgerEntry["record"]): boolean;
  reopens(record: LedgerEntry["record"]): boolean;
} {
  const admitted = new Set<unknown>();
  const refused = new Set<unknown>();
  for (const { record } of entries)
    if (record.type === "gate-decision" && record.gate === "inbound-gate" && !fromCore(record)) {
      if (record.outcome === "admit") admitted.add(record.messageDigest);
      if (record.outcome === "refuse") refused.add(record.messageDigest);
    }
  for (const digest of admitted) refused.delete(digest);
  return {
    extendsConversation(record) {
      if (digestLinks(record).some((digest) => refused.has(digest))) return false;
      if (recordKind(record.type) !== "arrival") return true;
      // Of what the gate examined, only its checks of its own actions and of admitted messages.
      return (
        (record.type === "gate-check" || record.type === "gate-decision") &&
        (record.gate === "outbound-gate" || admitted.has(record.messageDigest))
      );
    },
    reopens: ({ type, digest }) => type === "message-in" && admitted.has(digest),
  };
}

/** The conversations each entry is shown to belong to, in the order of the entries. */
export function entryConversations(
  entries: readonly LedgerEntry[],
  checkpoint?: LedgerEntry,
): (readonly string[])[] {
  const { named } = statedLengths(entries, undefined, checkpoint);
  return placeEntries(entries, new RecordedAgreements(entries), named);
}

/**
 * Entries that should have named their conversation and don't can be a further entry of any
 * conversation still open. Each one carries those on, until the stated period passes with
 * no such entry. `reach` gives how far the entries from one position on carry it.
 */
function carriedOn(
  entries: readonly LedgerEntry[],
  indexes: readonly number[],
  period: number,
): (span: Span) => number {
  const times = indexes.map((index) => time(Date.parse(entries[index]!.at)));
  const reach = [...times];
  for (let i = reach.length - 2; i >= 0; i--)
    if (times[i + 1]! - times[i]! <= period) reach[i] = Math.max(times[i]!, reach[i + 1]!);
  return ({ last, lastAt }) => {
    let low = 0;
    let high = indexes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (indexes[middle]! <= last) low = middle + 1;
      else high = middle;
    }
    return low < indexes.length && times[low]! - lastAt <= period
      ? Math.max(lastAt, reach[low]!)
      : lastAt;
  };
}

/**
 * For each entry that isn't placed, the longest that any conversation it could belong to is
 * kept: every one running at its position, and the next to begin if that is within `period`.
 * Each position is settled once, by the longest-kept conversation that spans it.
 */
function keepUnplaced(
  entries: readonly LedgerEntry[],
  unplaced: readonly number[],
  spans: readonly { readonly span: Span; readonly keep: Keep }[],
  period: number,
): Map<number, Keep> {
  const size = entries.length;
  const result = new Map<number, Keep>();
  const free = Int32Array.from({ length: size + 1 }, (_, index) => index + 1);
  free[size] = size;
  for (const index of unplaced) free[index] = index;
  const nextFree = (from: number): number => {
    let root = from;
    while (free[root] !== root) root = free[root]!;
    for (let at = from; free[at] !== at; ) {
      const step = free[at]!;
      free[at] = root;
      at = step;
    }
    return root;
  };
  const longestFirst = [...spans].sort(
    (a, b) =>
      Number(b.keep.held) - Number(a.keep.held) ||
      (a.keep.start === b.keep.start ? 0 : b.keep.start - a.keep.start),
  );
  for (const { span, keep } of longestFirst)
    for (let index = nextFree(span.first + 1); index < span.last; index = nextFree(index)) {
      result.set(index, keep);
      free[index] = index + 1;
    }
  const beginning = new Map<number, Keep>();
  for (const { span, keep } of spans)
    beginning.set(span.first, later(keep, beginning.get(span.first)));
  const waiting = new Set(unplaced);
  let next: { readonly keep: Keep; readonly at: number } | undefined;
  for (let index = size - 1; index >= 0; index--) {
    const at = time(Date.parse(entries[index]!.at));
    // Two times that can't be read are not shown to be apart.
    if (next && waiting.has(index) && !(next.at - at > period))
      result.set(index, later(next.keep, result.get(index)));
    const keep = beginning.get(index);
    if (keep) next = { keep, at };
  }
  return result;
}

/** When an undated question expires, independent of the time for claims. */
export function questionExpiry(policy: RecordPolicy, since: string, peerEnd?: string): string {
  const end = Date.parse(since) + lengthsOf(policy).period;
  return peerEnd && Date.parse(peerEnd) < end ? peerEnd : new Date(end).toISOString();
}

/** The period a policy states, and that or the time for claims, whichever is longer. */
function lengthsOf(policy: RecordPolicy | "unreadable"): { period: number; length: number } {
  if (policy === "unreadable") return { period: Infinity, length: Infinity };
  const days = (value: string) => (wholeDays(value) ?? Infinity) * DAY;
  const period = days(policy.period);
  const { timeForClaims } = policy;
  // Both run from the same start, so the later one decides.
  const claims = timeForClaims.given ? days(timeForClaims.duration) : 0;
  return { period, length: Math.max(period, claims) };
}

/**
 * The length of each entry's period: that of the policy in force when it was written, or of any
 * stated later if that is longer. Entries written after a change have only the new one. Also
 * the longest stated period, and which entries were written by an agent that names conversations.
 */
function statedLengths(
  entries: readonly LedgerEntry[],
  policy: RecordPolicy | undefined,
  checkpoint: LedgerEntry | undefined,
): { lengths: number[]; period: number; named: boolean[] } {
  const own = entries.map(statedPolicy);
  const before: number[] = [];
  const named: boolean[] = [];
  const kept = keptPolicy(checkpoint);
  let inForce = kept ? lengthsOf(kept.policy) : { period: 0, length: 0 };
  let { period } = inForce;
  const activation = checkpoint?.record.implementation as LedgerEntry | null | undefined;
  let naming = !!activation?.record && activationStatesRecordPolicy(activation);
  for (const [index, entry] of entries.entries()) {
    before.push(inForce.length);
    const next = own[index];
    // A statement without a policy is one by an earlier version, which names no conversation.
    if (entry.record.type === "implementation-statement" && !fromCore(entry.record))
      naming = next?.value !== undefined;
    named.push(naming);
    if (!next) continue;
    inForce = lengthsOf(next.policy);
    period = Math.max(period, inForce.period);
  }
  let following = 0;
  if (policy) {
    const given = lengthsOf(policy);
    following = given.length;
    period = Math.max(period, given.period);
  }
  const lengths = before.map(() => Infinity);
  for (let index = entries.length - 1; index >= 0; index--) {
    const next = own[index];
    if (next) following = Math.max(following, lengthsOf(next.policy).length);
    // Without any stated period there is nothing an entry could be shown to have outlasted.
    lengths[index] = Math.max(following, before[index]!) || Infinity;
  }
  return { lengths, period, named };
}

/**
 * When the period of each entry ends, and what holds it. `checkpoint` is the kept point of a
 * prefix already removed, which carries the policy that was in force there. A stated policy
 * that can't be read leaves no period that can be shown to have ended.
 */
export function recordPeriods(
  entries: readonly LedgerEntry[],
  policy: RecordPolicy | undefined,
  {
    checkpoint,
    workEnds,
  }: {
    readonly checkpoint?: LedgerEntry;
    /** Earliest start of the period for work still recorded in runtime state. */
    readonly workEnds?: ReadonlyMap<string, number>;
  } = {},
): EntryPeriod[] {
  const { lengths, period, named } = statedLengths(entries, policy, checkpoint);
  const agreements = new RecordedAgreements(entries);
  const placed = placeEntries(entries, agreements, named);
  const { extendsConversation, reopens } = messageEffects(entries);
  const spans = new Map<string, Span>();
  const releases = new Map<string, string>();
  const trust = new Map<string, { conversation: string; expiry: number }>();
  const ends = new Map(workEnds);
  const extend = (conversation: string, end: number) =>
    ends.set(conversation, Math.max(ends.get(conversation) ?? 0, end));
  for (const [index, { at, record }] of entries.entries()) {
    const own = time(Date.parse(at));
    for (const conversation of placed[index]!) {
      const span = spans.get(conversation);
      // One the core asked for is a further entry, but gives other entries no place in it.
      if (fromCore(record)) {
        if (span) span.lastAt = Math.max(span.lastAt, own);
      } else if (span) {
        if (!extendsConversation(record)) continue;
        span.last = index;
        if (reopens(record)) span.closedAt = undefined;
        span.lastAt = Math.max(span.lastAt, own);
      } else spans.set(conversation, { first: index, last: index, lastAt: own });
    }
    // Older ends name only the message. An intention alone is no evidence that
    // the runtime is still releasing it. Only workEnds can hold it open.
    if (
      !fromCore(record) &&
      (record.type === "message-out" || record.type === "message-release-aborted") &&
      typeof record.id === "string"
    ) {
      const conversation = releases.get(record.id);
      if (conversation !== undefined) {
        releases.delete(record.id);
        extend(conversation, own);
      }
    }
    if (!fromCore(record) && typeof record.conversation === "string") {
      const { type, conversation, id } = record;
      // Expired trust questions can leave state before removal is requested.
      if (
        type === "trust-requested" &&
        typeof record.digest === "string" &&
        typeof record.expiresAt === "string"
      )
        trust.set(record.digest, {
          conversation,
          expiry: Math.min(time(Date.parse(record.expiresAt)), own + (period || Infinity)),
        });
      if (type === "approval" && typeof record.actionDigest === "string")
        trust.delete(record.actionDigest);
      if (type === "message-release-intended" && typeof id === "string")
        releases.set(id, conversation);
      if (type === "question-dropped" && typeof record.actionDigest === "string")
        trust.delete(record.actionDigest);
      if (
        type === "question-dropped" ||
        type === "approval" ||
        type === "offer-withdrawn" ||
        (type === "outcome" &&
          typeof record.activity === "string" &&
          record.conclusion !== "uncertain")
      )
        extend(conversation, own);
    }
    const span =
      CLOSING.has(record.type) && !fromCore(record) && typeof record.conversation === "string"
        ? spans.get(record.conversation)
        : undefined;
    if (span) span.closedAt = Math.max(span.closedAt ?? own, own);
  }
  for (const { conversation, expiry } of trust.values()) extend(conversation, expiry);
  const belongsToNone = (index: number) => {
    const kind = recordKind(entries[index]!.record.type);
    return kind === "none" || (kind === "sometimes" && named[index]);
  };
  const unplaced = [...entries.keys()].filter(
    (index) => !placed[index]!.length && !belongsToNone(index),
  );
  const unnamed = unplaced.filter((index) => {
    const { record } = entries[index]!;
    return !fromCore(record) && recordKind(record.type) !== "arrival";
  });
  const carry = carriedOn(entries, unnamed, period);
  const keeps = new Map<string, { span: Span; keep: Keep }>();
  for (const [conversation, span] of spans)
    keeps.set(conversation, {
      span,
      keep: later(
        { start: Math.max(span.closedAt ?? carry(span), ends.get(conversation) ?? 0), held: false },
        agreements.inConversation(conversation),
      ),
    });
  const possible = keepUnplaced(entries, unplaced, [...keeps.values()], period);
  const filed = coveredBy(openFiledRanges(entries));
  const carrying = new Set(unnamed);

  const heldStatements = new Set<string>();
  const periods = entries.map((entry, index): EntryPeriod => {
    const { seq, at, record, statement } = entry;
    let keep: Keep = { start: time(Date.parse(at)), held: false };
    for (const conversation of placed[index]!) keep = later(keep, keeps.get(conversation)?.keep);
    keep = later(keep, possible.get(index));
    const name = agreementNamedIn(record);
    if (name !== undefined) keep = later(keep, agreements.keep(name));
    // A duty names the agreement it comes from, an action its basis and a check what it applied.
    if (!fromCore(record))
      for (const value of [record.source, record.basis, record.appliedRule])
        if (typeof value === "string") keep = later(keep, agreements.formed(value)?.keep);
    const heldBy = keep.held ? "agreement" : filed(seq) ? "open-claim" : undefined;
    if (heldBy && statement) heldStatements.add(statement);
    return {
      seq,
      ends: keep.start + lengths[index]!,
      ...(heldBy ? { heldBy } : {}),
      ...(carrying.has(index) ? { unnamed: true } : {}),
    };
  });
  return periods.map((period, index) => {
    const { record } = entries[index]!;
    return !period.heldBy &&
      record.type === "implementation-statement" &&
      heldStatements.has(String(record.digest))
      ? { ...period, heldBy: "activation" }
      : period;
  });
}

/**
 * The ends of the whole segments that may be removed now, oldest first. Stops at the first
 * segment with an entry that is held or still within its period, so nothing is ever removed
 * from the middle. `boundaries` are the last points of the complete segments, oldest first.
 */
export function expiredSegments(
  entries: readonly LedgerEntry[],
  boundaries: readonly LedgerHead[],
  policy: RecordPolicy | undefined,
  at: string,
  kept?: Parameters<typeof recordPeriods>[2],
): LedgerHead[] {
  const now = Date.parse(at);
  // With the clock behind the record, no period can be shown to have ended.
  if (!entries.every((entry) => Date.parse(entry.at) <= now)) return [];
  const periods = recordPeriods(entries, policy, kept);
  const expired: LedgerHead[] = [];
  let index = 0;
  for (const boundary of boundaries) {
    const start = index;
    while (index < entries.length && (entries[index]?.seq ?? 0) <= boundary.seq) {
      const period = periods[index++];
      if (!period || period.heldBy || !(period.ends <= now)) return expired;
    }
    const last = entries[index - 1];
    if (index === start || last?.seq !== boundary.seq || last.hash !== boundary.hash)
      return expired;
    expired.push({ seq: boundary.seq, hash: boundary.hash });
  }
  return expired;
}

/**
 * The witness receipts a kept point carries: those that name a removed point and that a
 * range still in the record starts from or runs through.
 */
export function receiptsForKeptPoint(receipts: readonly string[], boundary: LedgerHead): string[] {
  return [...new Set(receipts)].filter((jws) => {
    let receipt: Record<string, unknown>;
    try {
      receipt = decodeCompactPayload(jws);
    } catch {
      return false;
    }
    const { seq, hash } = receipt;
    if (seq === boundary.seq) return hash === boundary.hash;
    const interval = receipt.interval as { from?: { seq?: unknown } } | undefined;
    const from = interval?.from?.seq;
    return (
      typeof seq === "number" &&
      seq > boundary.seq &&
      typeof from === "number" &&
      from > 0 &&
      from <= boundary.seq
    );
  });
}
