// AUTHORED-BY Claude Opus 5.6
/**
 * The record policy of accountability profile `local-ledger`, version 0.2 (AC-4a).
 *
 * An agent that opts in publishes the policy in its description. This module builds and reads
 * the published policy, and works out from the record alone when the period of each entry ends
 * and what holds it past that time. It uses nothing from runtime state, because state is
 * compacted on its own schedule.
 *
 * Every rule here errs towards keeping an entry. An entry this module can't place in a
 * conversation is treated as belonging to each one it could belong to. An agreement with no
 * recorded end is in effect, and so is one the record names but doesn't show. A claim with no
 * recorded close is open.
 *
 * A peer chooses the ids of its messages, conversations and cases, so an id decides something
 * only where a gate wrote it in a member with that meaning. A string that happens to equal an
 * id decides nothing.
 */
import { z } from "zod";
import type { LedgerEntry, LedgerHead } from "../store/ledger.js";
import { decodeCompactPayload } from "../wire/inspect.js";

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

type StatedPolicy = "none" | "unreadable" | RecordPolicy;

/** What the statement an activation entry carries says about the record's period. */
function statedPolicy({ record }: LedgerEntry): StatedPolicy {
  if (record.type !== "implementation-statement") return "none";
  let description: unknown;
  try {
    ({ description } = decodeCompactPayload(String(record.jws)));
  } catch {
    return "unreadable";
  }
  if (!description || typeof description !== "object" || !("recordPolicy" in description))
    return "none";
  return publishedRecordPolicy(description) ?? "unreadable";
}

/** Whether an activation entry's statement publishes a record policy, valid or not. */
export function activationStatesRecordPolicy(entry: LedgerEntry): boolean {
  const stated = statedPolicy(entry);
  if (stated !== "unreadable") return stated !== "none";
  try {
    decodeCompactPayload(String(entry.record.jws));
    return true;
  } catch {
    // Nothing shows a policy here. Count-based pruning did not depend on the statement before.
    return false;
  }
}

export interface EntryPeriod {
  readonly seq: number;
  /** When the period ends, in epoch milliseconds. Infinity when the record can't show an end. */
  readonly ends: number;
  /** What holds the entry, whatever its period says. */
  readonly heldBy?: "agreement" | "open-claim" | "activation";
}

/** Kinds that belong to no conversation, so their period starts at their own time. */
const NO_CONVERSATION = new Set([
  "implementation-statement",
  "ledger-checkpoint",
  "retention-compaction",
  "recovery",
  "principal-instruction",
  "mandate-revoked",
  "grant",
  "witness-receipt-held",
  "record-anchor-receipt",
  "configuration-memory-evicted",
  "configuration-eviction-burst",
]);
/**
 * Kinds that something arriving from outside can cause before it is let into a conversation.
 * On their own they never make a conversation last longer. Otherwise a sender that was never
 * admitted could stop anything from being removed.
 */
const ARRIVAL = new Set([
  "verification",
  "gate-check",
  "gate-decision",
  "rejection",
  "duplicate",
  "representation-assessment",
  "source-authority",
  "public-access-served",
  "service-check",
  "service-decision",
]);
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
  return DIGEST_LINKS.map((key) => record[key]).filter(
    (value): value is string => typeof value === "string" && DIGEST.test(value),
  );
}

/** Every agreement an entry names, by id or by the digest of its terms. */
export function agreementsNamedIn(record: LedgerEntry["record"]): Set<string> {
  const names = new Set<string>();
  // A checkpoint names the agreements that ended in what was removed.
  if (record.type === "ledger-checkpoint") return names;
  const pending: { value: unknown; key: string }[] = [{ value: record, key: "" }];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { value, key } = next;
    if (typeof value === "string") {
      if (key === "agreement") names.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) pending.push({ value: item, key });
    } else if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value)) pending.push({ value: item, key: name });
    }
  }
  return names;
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

  constructor(entries: readonly LedgerEntry[], checkpoint: LedgerEntry | undefined) {
    for (const [name, start] of keptAgreementEnds(checkpoint))
      this.#referred.set(name, { keep: { start, held: false }, seq: 0 });
    // An agreement's id comes from its offer, so an offeror can form two with one id. Each is
    // told apart by its conversation, and an end counts for the one it names.
    const agreements = new Map<string, Map<string | undefined, FormedAgreement>>();
    for (const { at, seq, record } of entries) {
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
function keptAgreementEnds(checkpoint: LedgerEntry | undefined): [string, number][] {
  const ends = checkpoint?.record.endedAgreements;
  if (!ends || typeof ends !== "object" || Array.isArray(ends)) return [];
  return Object.entries(ends).map(([name, at]) => [name, time(Date.parse(String(at)))]);
}

/** An unreadable time can't be shown to have passed. */
const time = (value: number) => (Number.isNaN(value) ? Number.POSITIVE_INFINITY : value);

/**
 * For each segment end in `points`, the ends of the agreements that an entry after it still
 * names and whose formation or end is not after it. Without them such an entry would name an
 * agreement that nothing shows to have ended, and would be held for good.
 */
export function agreementEndsForKeptPoints(
  entries: readonly LedgerEntry[],
  points: readonly LedgerHead[],
  checkpoint?: LedgerEntry,
): Record<string, string>[] {
  const agreements = new RecordedAgreements(entries, checkpoint);
  const lastNamed = new Map<string, number>();
  for (const { seq, record } of entries)
    for (const name of agreementsNamedIn(record)) lastNamed.set(name, seq);
  return points.map((point) => {
    const kept: [string, string][] = [];
    for (const [name, last] of lastNamed) {
      if (last <= point.seq) continue;
      const ended = agreements.endedWithin(name, point.seq);
      if (ended !== undefined)
        kept.push([name, Number.isFinite(ended) ? new Date(ended).toISOString() : "unreadable"]);
    }
    return Object.fromEntries(kept);
  });
}

/** The agreements that hold entries now. A host ends one with `recordAgreementEnded`. */
export function agreementsInEffect(
  entries: readonly LedgerEntry[],
  checkpoint?: LedgerEntry,
): { readonly agreement: string; readonly formed: boolean }[] {
  const agreements = new RecordedAgreements(entries, checkpoint);
  const formed = new Set<string>();
  const named = new Set<string>();
  for (const { record } of entries) {
    if (record.type === "agreement" && typeof record.id === "string") formed.add(record.id);
    for (const name of agreementsNamedIn(record)) named.add(name);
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
  closedAt?: number;
}

/**
 * The conversations each entry is shown to belong to: the one the gate wrote on it, those of
 * an entry about the same message or action, and that of an agreement it names.
 *
 * Two kinds of entry name a message by id alone. An id this agent gave to a message it sent is
 * its own. An id in what it received was chosen by the sender, who can use one again, so it
 * stands for the latest message received with it when the entry was written.
 */
function placeEntries(
  entries: readonly LedgerEntry[],
  agreements: RecordedAgreements,
): (readonly string[])[] {
  const byDigest = new Map<string, Set<string>>();
  const sent = new Map<string, string>();
  const received = new Map<string, string>();
  for (const { record } of entries) {
    const conversation = conversationOf(record);
    if (conversation === undefined) continue;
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
  return entries.map(({ record }) => {
    const own = conversationOf(record);
    if (record.type === "message-in" && own !== undefined && typeof record.id === "string")
      received.set(record.id, own);
    if (own === undefined && NO_CONVERSATION.has(record.type)) return [];
    const placed = new Set(own === undefined ? [] : [own]);
    for (const digest of digestLinks(record))
      for (const conversation of byDigest.get(digest) ?? []) placed.add(conversation);
    const named = byMessage(record);
    if (named !== undefined) placed.add(named);
    // A duty names the agreement it comes from as its source.
    for (const name of [record.agreement, record.source]) {
      const formed = typeof name === "string" ? agreements.formed(name) : undefined;
      if (formed?.conversation !== undefined) placed.add(formed.conversation);
    }
    return [...placed];
  });
}

/**
 * Entries that some conversation caused but that don't say which can be a further entry of
 * any conversation still open. Each one carries those on, until the stated period passes with
 * no such entry. `reach` gives how far the entries from one position on carry it.
 */
function carriedOn(
  entries: readonly LedgerEntry[],
  unplaced: readonly number[],
  period: number,
): (span: Span) => number {
  const indexes = unplaced.filter((index) => !ARRIVAL.has(entries[index]!.record.type));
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
 * kept: every one running at its position, and the next to begin. Each position is settled
 * once, by the longest-kept conversation that spans it.
 */
function keepUnplaced(
  size: number,
  unplaced: readonly number[],
  spans: readonly { readonly span: Span; readonly keep: Keep }[],
): Map<number, Keep> {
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
  let next: Keep | undefined;
  for (let index = size - 1; index >= 0; index--) {
    if (next && waiting.has(index)) result.set(index, later(next, result.get(index)));
    next = beginning.get(index) ?? next;
  }
  return result;
}

/**
 * When the period of each entry ends, and what holds it. `checkpoint` is the kept point of a
 * prefix already removed, and `activation` the activation entry kept in it. When the
 * statements in the record state different periods, the longest applies to every entry. A
 * stated policy that can't be read leaves no period that can be shown to have ended.
 */
export function recordPeriods(
  entries: readonly LedgerEntry[],
  policy: RecordPolicy | undefined,
  kept: { readonly checkpoint?: LedgerEntry; readonly activation?: LedgerEntry } = {},
): EntryPeriod[] {
  // The period and the time for claims run from the same start, so the later one decides.
  let period = 0;
  let length = 0;
  const state = (stated: StatedPolicy) => {
    if (stated === "none") return;
    const days = (value: string) => wholeDays(value) ?? Number.POSITIVE_INFINITY;
    const own = stated === "unreadable" ? Number.POSITIVE_INFINITY : days(stated.period);
    const claims =
      stated !== "unreadable" && stated.timeForClaims.given
        ? days(stated.timeForClaims.duration)
        : 0;
    period = Math.max(period, own * DAY);
    length = Math.max(length, own * DAY, claims * DAY);
  };
  if (policy) state(policy);
  if (kept.activation) state(statedPolicy(kept.activation));
  for (const entry of entries) state(statedPolicy(entry));
  // Without any stated period there is nothing an entry could be shown to have outlasted.
  if (!length) length = Number.POSITIVE_INFINITY;

  const agreements = new RecordedAgreements(entries, kept.checkpoint);
  const placed = placeEntries(entries, agreements);
  const spans = new Map<string, Span>();
  for (const [index, { at, record }] of entries.entries()) {
    const own = time(Date.parse(at));
    for (const conversation of placed[index]!) {
      const span = spans.get(conversation);
      if (span) {
        span.last = index;
        span.lastAt = Math.max(span.lastAt, own);
      } else spans.set(conversation, { first: index, last: index, lastAt: own });
    }
    const span =
      CLOSING.has(record.type) && typeof record.conversation === "string"
        ? spans.get(record.conversation)
        : undefined;
    if (span) span.closedAt = Math.max(span.closedAt ?? own, own);
  }
  const unplaced = [...entries.keys()].filter(
    (index) => !placed[index]!.length && !NO_CONVERSATION.has(entries[index]!.record.type),
  );
  const carry = carriedOn(entries, unplaced, period);
  const keeps = new Map<string, { span: Span; keep: Keep }>();
  for (const [conversation, span] of spans)
    keeps.set(conversation, {
      span,
      keep: later(
        { start: span.closedAt ?? carry(span), held: false },
        agreements.inConversation(conversation),
      ),
    });
  const possible = keepUnplaced(entries.length, unplaced, [...keeps.values()]);
  const filed = coveredBy(openFiledRanges(entries));

  const heldStatements = new Set<string>();
  const periods = entries.map((entry, index): EntryPeriod => {
    const { seq, at, record, statement } = entry;
    let keep: Keep = { start: time(Date.parse(at)), held: false };
    for (const conversation of placed[index]!) keep = later(keep, keeps.get(conversation)?.keep);
    keep = later(keep, possible.get(index));
    for (const name of agreementsNamedIn(record)) keep = later(keep, agreements.keep(name));
    // A duty names the agreement it comes from, and a check names the one it applied.
    for (const value of [record.source, record.appliedRule])
      if (typeof value === "string") keep = later(keep, agreements.formed(value)?.keep);
    const heldBy = keep.held ? "agreement" : filed(seq) ? "open-claim" : undefined;
    if (heldBy && statement) heldStatements.add(statement);
    return { seq, ends: keep.start + length, ...(heldBy ? { heldBy } : {}) };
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
