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
 * recorded end is in effect. A claim with no recorded close is open.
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

function activationDescription(entry: LedgerEntry): unknown {
  const { type, jws } = entry.record;
  if (type !== "implementation-statement" || typeof jws !== "string") return undefined;
  try {
    return decodeCompactPayload(jws).description;
  } catch {
    return undefined;
  }
}

/** Whether an activation entry's statement publishes a record policy, valid or not. */
export function activationStatesRecordPolicy(entry: LedgerEntry): boolean {
  const description = activationDescription(entry);
  return !!description && typeof description === "object" && "recordPolicy" in description;
}

export interface EntryPeriod {
  readonly seq: number;
  /** When the period ends, in epoch milliseconds. Infinity when the entry's time is unreadable. */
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
const CLOSING = new Set(["closed-locally", "closed-by-peer"]);
/** Members whose value names one message, action, approval, agreement or act. */
const LINKS = new Set([
  "id",
  "digest",
  "message",
  "messageId",
  "messageDigest",
  "actionId",
  "actionDigest",
  "approval",
  "agreement",
  "offer",
  "acceptance",
  "withdrawal",
  "wireDigest",
  "requestDigest",
  "protectedObject",
  "activity",
  "effectKey",
  "case",
]);

interface Named {
  readonly strings: Set<string>;
  readonly conversations: Set<string>;
  readonly agreements: Set<string>;
  readonly links: Set<string>;
}

/** The identifiers an entry names. Signed documents inside it are not opened. */
function namedIn(record: LedgerEntry["record"]): Named {
  const named: Named = {
    strings: new Set(),
    conversations: new Set(),
    agreements: new Set(),
    links: new Set(),
  };
  const pending: { value: unknown; key: string; depth: number }[] = [
    { value: record, key: "", depth: 0 },
  ];
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { value, key, depth } = next;
    if (typeof value === "string") {
      if (key === "jws" || key === "receipt") continue;
      named.strings.add(value);
      if (key === "conversation") named.conversations.add(value);
      if (key === "agreement") named.agreements.add(value);
      // `id` and `digest` of a nested object are often shared, such as an operation's.
      if (LINKS.has(key) && (depth === 1 || (key !== "id" && key !== "digest")))
        named.links.add(value);
    } else if (value && typeof value === "object") {
      if (Array.isArray(value))
        for (const item of value) pending.push({ value: item, key, depth: depth + 1 });
      else
        for (const [name, item] of Object.entries(value))
          pending.push({ value: item, key: name, depth: depth + 1 });
    }
  }
  return named;
}

/**
 * The conversations each entry belongs to, by the ids it names or by a message, action or
 * approval it shares with an entry that names one. An entry still unplaced gets every
 * conversation running at its position and the next one to begin.
 */
function placeEntries(entries: readonly LedgerEntry[], named: readonly Named[]): Set<string>[] {
  const known = new Set(named.flatMap(({ conversations }) => [...conversations]));
  const placed = named.map(
    ({ strings }) => new Set([...strings].filter((value) => known.has(value))),
  );
  const byLink = new Map<string, Set<string>>();
  const publish = (index: number) => {
    for (const link of named[index]?.links ?? []) {
      const conversations = byLink.get(link) ?? new Set();
      for (const conversation of placed[index] ?? []) conversations.add(conversation);
      byLink.set(link, conversations);
    }
  };
  for (const [index, conversations] of placed.entries()) if (conversations.size) publish(index);
  let open = [...entries.keys()].filter(
    (index) => !placed[index]?.size && !NO_CONVERSATION.has(entries[index]?.record.type ?? ""),
  );
  for (let changed = true; changed; ) {
    changed = false;
    open = open.filter((index) => {
      for (const link of named[index]?.links ?? [])
        for (const conversation of byLink.get(link) ?? []) placed[index]?.add(conversation);
      if (!placed[index]?.size) return true;
      publish(index);
      changed = true;
      return false;
    });
  }
  const spans = new Map<string, { first: number; last: number }>();
  for (const [index, conversations] of placed.entries())
    for (const conversation of conversations) {
      const span = spans.get(conversation);
      if (span) span.last = index;
      else spans.set(conversation, { first: index, last: index });
    }
  for (const index of open) {
    let next = Number.POSITIVE_INFINITY;
    for (const { first } of spans.values()) if (first > index) next = Math.min(next, first);
    for (const [conversation, { first, last }] of spans)
      if ((first < index && index < last) || first === next) placed[index]?.add(conversation);
  }
  return placed;
}

interface AgreementRecord {
  readonly conversation?: string;
  /** Epoch milliseconds. Absent while the record shows no end. */
  readonly ended?: number;
}

function agreementsIn(
  entries: readonly LedgerEntry[],
  named: readonly Named[],
): Map<string, AgreementRecord> {
  const agreements = new Map<string, AgreementRecord>();
  // An agreement that is only referred to, with neither its formation nor its end in the
  // record, can't be shown to have ended.
  for (const { agreements: ids } of named) for (const id of ids) agreements.set(id, {});
  for (const { at, record } of entries) {
    const conversation =
      typeof record.conversation === "string" ? { conversation: record.conversation } : {};
    if (record.type === "agreement" && typeof record.id === "string")
      agreements.set(record.id, conversation);
    if (typeof record.agreement !== "string") continue;
    const known = agreements.get(record.agreement);
    if (record.type === "agreement-voided" || record.type === "agreement-ended")
      agreements.set(record.agreement, { ...known, ended: Date.parse(at) });
    else if (record.type === "agreement-transition") {
      const over = ["void", "ended", "replaced"].includes(String(record.status));
      const { ended: _ended, ...rest } = known ?? {};
      agreements.set(record.agreement, over ? { ...rest, ended: Date.parse(at) } : rest);
    }
  }
  return agreements;
}

export interface FiledRange {
  readonly case: string;
  readonly forum: string;
  /** The range is the entries after `from`, up to and including `through`. */
  readonly from: number;
  readonly through: number;
}

/** The ranges filed with a forum whose claim the record doesn't show as closed. */
export function openFiledRanges(entries: readonly LedgerEntry[]): FiledRange[] {
  let open: FiledRange[] = [];
  for (const { seq, record } of entries) {
    if (record.type === "record-range-filed") {
      const { from, through } = record;
      open.push({
        case: String(record.case),
        forum: String(record.forum),
        // An unreadable bound widens the range to everything it could cover.
        from: Number.isSafeInteger(from) ? (from as number) : 0,
        through: Number.isSafeInteger(through) ? (through as number) : seq,
      });
    } else if (record.type === "forum-claim-closed") {
      open = open.filter((range) => range.case !== record.case || range.forum !== record.forum);
    }
  }
  return open;
}

/**
 * When the period of each entry ends, and what holds it. `checkpointed` is the activation
 * entry kept for a prefix already removed. When the statements in the record state different
 * periods, the longest applies to every entry.
 */
export function recordPeriods(
  entries: readonly LedgerEntry[],
  policy: RecordPolicy,
  checkpointed?: LedgerEntry,
): EntryPeriod[] {
  const stated = [policy];
  for (const entry of checkpointed ? [checkpointed, ...entries] : entries) {
    const earlier = publishedRecordPolicy(activationDescription(entry));
    if (earlier) stated.push(earlier);
  }
  // The period and the time for claims run from the same start, so the later one decides.
  const length = Math.max(
    ...stated.flatMap(({ period, timeForClaims }) => [
      wholeDays(period) ?? Number.POSITIVE_INFINITY,
      timeForClaims.given ? (wholeDays(timeForClaims.duration) ?? Number.POSITIVE_INFINITY) : 0,
    ]),
  );
  const named = entries.map(({ record }) => namedIn(record));
  const placed = placeEntries(entries, named);
  const agreements = agreementsIn(entries, named);
  const filed = openFiledRanges(entries);

  const closed = new Map<string, number>();
  const lastEntry = new Map<string, number>();
  for (const [index, { at, record }] of entries.entries()) {
    const time = Date.parse(at);
    // NaN carries through Math.max, so one unreadable time keeps its whole conversation.
    for (const conversation of placed[index] ?? [])
      lastEntry.set(conversation, Math.max(lastEntry.get(conversation) ?? time, time));
    if (CLOSING.has(record.type) && typeof record.conversation === "string")
      closed.set(record.conversation, Math.max(closed.get(record.conversation) ?? time, time));
  }

  const periods = entries.map((entry, index): EntryPeriod => {
    const conversations = placed[index] ?? new Set<string>();
    let start = Date.parse(entry.at);
    for (const conversation of conversations)
      start = Math.max(start, closed.get(conversation) ?? lastEntry.get(conversation) ?? start);
    let heldBy: EntryPeriod["heldBy"];
    for (const [id, agreement] of agreements) {
      const concerns =
        named[index]?.strings.has(id) ||
        (agreement.conversation !== undefined && conversations.has(agreement.conversation));
      if (!concerns) continue;
      if (agreement.ended === undefined) heldBy = "agreement";
      else start = Math.max(start, agreement.ended);
    }
    if (filed.some(({ from, through }) => entry.seq > from && entry.seq <= through))
      heldBy ??= "open-claim";
    const ends = start + length * DAY;
    return {
      seq: entry.seq,
      ends: Number.isNaN(ends) ? Number.POSITIVE_INFINITY : ends,
      ...(heldBy ? { heldBy } : {}),
    };
  });

  const heldStatements = new Set<string>();
  for (const [index, { heldBy }] of periods.entries()) {
    const statement = entries[index]?.statement;
    if (heldBy && statement) heldStatements.add(statement);
  }
  return periods.map((period, index) => {
    const record = entries[index]?.record;
    return !period.heldBy &&
      record?.type === "implementation-statement" &&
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
  policy: RecordPolicy,
  at: string,
  checkpointed?: LedgerEntry,
): LedgerHead[] {
  const now = Date.parse(at);
  // With the clock behind the record, no period can be shown to have ended.
  if (!entries.every((entry) => Date.parse(entry.at) <= now)) return [];
  const periods = recordPeriods(entries, policy, checkpointed);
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
