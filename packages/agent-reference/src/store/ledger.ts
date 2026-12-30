// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-d)
// AUTHORED-BY Codex GPT-6 (Review round 7)
// AUTHORED-BY Claude Opus 5.6
/**
 * The evidence ledger: an append-only, hash-chained log of the separate records
 * (verification, representation, source authority, authorisation, agreement, grant,
 * activity, outcome, rejection, message digests).
 *
 * The chain lets a reader detect modification, reordering or truncation-in-the-middle of
 * the entries it holds. It does NOT prove completeness: events the writer never recorded,
 * and truncation of the tail, are outside what the chain can show (CT-10). The ledger is
 * written by the runtime/enforcement components, not by domain handlers.
 *
 * Bounded retention (file ledger): the current segment rotates after `segmentMaxEntries`
 * entries; retention keeps `maxSegments` archived segments after pruning. Before a segment
 * is deleted a `ledger-checkpoint` entry records its last sequence number and hash, so the
 * retained chain still verifies from that point. Runtimes with an independent durable head
 * save that head before deleting any segments. Deleting evidence is a governance decision:
 * a managed deployment must set these bounds from its retention policy (and archive before
 * pruning); the pilot defaults are only a safety bound.
 *
 * A ledger kept under a record policy (`local-ledger` 0.2, AC-4a) is never pruned by count.
 * `prepareRemoval` works out from the entries which whole segments have ended their period
 * and are not held, and removes those from the oldest end, leaving a checkpoint that is the
 * kept point the remainder verifies from.
 */

import { DataFactory } from "n3";
import { digestOf } from "../core/canonical.js";
import { RecordedAgreements } from "../mechanisms/agreement-state.js";
import {
  activationStatesRecordPolicy,
  agreementEndsForKeptPoints,
  expiredSegments,
  policyInForce,
  type RecordPolicy,
  receiptsForKeptPoint,
  recordPolicySchema,
} from "../mechanisms/record-policy.js";
import { recordEntryDataset, recordEntryFrom, recordGraphIri } from "../model/store/record.js";
import {
  appendFileSync,
  Buffer,
  basename,
  closeSync,
  dirname,
  existsSync,
  fsyncSync,
  join,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "../platform/index.js";
import { decodeLocalStoreUtf8, readNQuads, writeNQuads } from "../wire/store-quads.js";
import { rejectDuplicateJsonMembers } from "../wire/strict-json.js";
import { fsyncDir, writeFileDurable } from "./state.js";

/** Any record with a `type`; stored as its JSON form. */
export type LedgerRecord = { readonly type: string };

export interface LedgerEntry {
  readonly seq: number;
  readonly at: string;
  readonly prev: string;
  readonly record: { readonly type: string; readonly [key: string]: unknown };
  readonly hash: string;
  /** Present on entries that support withholding the record while proving the chain. */
  readonly recordDigest?: string;
  /** V2 binds the implementation statement in force into the entry hash. */
  readonly sealVersion?: 2;
  readonly statement?: string;
}

export class LedgerRowError extends TypeError {
  override readonly name = "LedgerRowError";

  /** Zero-based index in the segment being decoded or the retained chain being verified. */
  constructor(
    readonly rowIndex: number,
    readonly rule: string,
  ) {
    super(`Corrupt ledger row ${rowIndex}: ${rule}`);
  }
}

export type LedgerRangeEntry =
  | LedgerEntry
  | (Omit<LedgerEntry, "record" | "recordDigest"> & {
      readonly recordDigest?: string;
      readonly record: null;
    });

/** The public chain fields a peer may attest after reviewing a private legacy approval row. */
export function legacyApprovalRedaction(entry: LedgerEntry): LedgerRangeEntry | undefined {
  if (entry.record.type !== "approval" || typeof entry.record.jws !== "string") return undefined;
  const { record: _record, ...header } = entry;
  return { ...header, record: null };
}

const STATEMENT_DIGEST = /^sha-256:[a-f0-9]{64}$/;
const GENESIS = "sha-256:genesis";

export interface LedgerHead {
  readonly seq: number;
  readonly hash: string;
}

export const LEDGER_GENESIS: LedgerHead = Object.freeze({ seq: 0, hash: GENESIS });

/** Whole segments whose checkpoints are written and that `remove` will delete. */
export interface RecordRemoval {
  /** The last entry to be removed: the point the remainder verifies from. */
  readonly through: LedgerHead;
  readonly segments: number;
  readonly entries: number;
  /** Call once the head that includes the checkpoints is durable. */
  remove(): void;
}

export interface EvidenceLedger {
  /** The writer's head, maintained independently of entries supplied to a reader. */
  head(): LedgerHead;
  enableRangeCommitments?(): void;
  deferPruning?(): void;
  /** The active segment contains an incomplete final append beyond its readable head. */
  readonly hasIncompleteTail?: boolean;
  /** Resume writes at a verified state-store head, excluding any uncommitted tail. */
  recoverUncommittedSuffix?(head: LedgerHead): void;
  /** Take back the rows after a head of this writer. Their writer must not have relied on them. */
  takeBack(head: LedgerHead): void;
  /** Take back what a failed append left behind, before anything reads the record. */
  settle?(): void;
  /** Write retention checkpoints and return the deletion to perform after saving the head. */
  preparePruning?(at: string, statement?: string): (() => void) | undefined;
  /** Keep every entry for its stated period. Turns count-based pruning off for good. */
  keepByPolicy?(policy: RecordPolicy): void;
  /** Whether a statement in the record publishes a record policy. It binds every later writer. */
  statesRecordPolicy?(): boolean;
  /** The policy the record states last, when it can be read. It stays until another is stated. */
  statedRecordPolicy?(): RecordPolicy | undefined;
  /**
   * Under `keepByPolicy`, or a policy the record states, write a checkpoint for each segment at
   * the oldest end whose entries have all ended their period and are not held. Undefined when
   * there is none.
   */
  prepareRemoval?(
    at: string,
    statement?: string,
    workEnds?: ReadonlyMap<string, number>,
  ): RecordRemoval | undefined;
  readonly requiresTrustedCheckpoint?: boolean;
  /** Present on host-managed ledgers that checkpoint state and entries together. */
  readonly reloaded?: boolean;
  /** Bind the supplied implementation statement into the entry seal. */
  append<T extends LedgerRecord>(record: T, at: string, statement?: string): LedgerEntry;
  entries(): readonly LedgerEntry[];
  /** A durable suffix, or the entire retained chain when the reader must rebuild. */
  readUpdates?(head?: LedgerHead): { entries: readonly LedgerEntry[]; reset: boolean };
}

function requireFiniteNumber(_key: string, value: unknown): unknown {
  if (typeof value === "number" && !Number.isFinite(value))
    throw new TypeError("Corrupt ledger: non-finite number");
  return value;
}

function snapshotRecord(record: LedgerRecord): LedgerEntry["record"] {
  // JSON serialization also normalizes negative zero to zero before sealing.
  return JSON.parse(JSON.stringify(record, requireFiniteNumber));
}

function readNumberRule(value: number): string | undefined {
  if (!Number.isFinite(value)) return "non-finite number";
  if (Object.is(value, -0)) return "negative zero";
}

function ledgerDigest(value: unknown, rowIndex?: number): string {
  // JSON serialization would collapse non-finite numbers to null and negative zero to zero.
  JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "number") {
      const rule = readNumberRule(item);
      if (rule) {
        if (rowIndex !== undefined) throw new LedgerRowError(rowIndex, rule);
        throw new TypeError(`Corrupt ledger: ${rule}`);
      }
    }
    return item;
  });
  return digestOf(value);
}

function seal(
  seq: number,
  at: string,
  prev: string,
  record: LedgerEntry["record"],
  committed: boolean,
  statement?: string,
): LedgerEntry {
  if (statement !== undefined && !STATEMENT_DIGEST.test(statement))
    throw new TypeError("Invalid implementation statement digest");
  const header = {
    seq,
    at,
    prev,
    ...(statement === undefined ? {} : { sealVersion: 2 as const, statement }),
  };
  if (!committed) return { ...header, record, hash: ledgerDigest({ ...header, record }) };
  const recordDigest = ledgerDigest(record);
  return { ...header, record, recordDigest, hash: ledgerDigest({ ...header, recordDigest }) };
}

function validSealHeader(entry: LedgerRangeEntry): boolean {
  return (
    !hasUnsealedField(entry) &&
    (entry.sealVersion === undefined
      ? entry.statement === undefined
      : entry.sealVersion === 2 &&
        typeof entry.statement === "string" &&
        STATEMENT_DIGEST.test(entry.statement))
  );
}

function validSeal(entry: LedgerRangeEntry, rowIndex: number): boolean {
  if (!validSealHeader(entry)) return false;
  const { seq, at, prev, record, recordDigest, hash, sealVersion, statement } = entry;
  const header = { seq, at, prev, ...(sealVersion === 2 ? { sealVersion, statement } : {}) };
  if (recordDigest !== undefined)
    return (
      (record === null || ledgerDigest(record, rowIndex) === recordDigest) &&
      ledgerDigest({ ...header, recordDigest }, rowIndex) === hash
    );
  return record !== null && ledgerDigest({ ...header, record }, rowIndex) === hash;
}

/** Check a disclosed row's seal independently of its chain and statement continuity. */
export function verifyLedgerEntrySeal(entry: LedgerEntry): boolean {
  return validSeal(entry, 0);
}

export interface MemoryLedgerOptions {
  /** Saved head from the same checkpoint as the entries. */
  readonly expectedHead: LedgerHead;
  /** Mode to use before the first entry. A nonempty chain supplies its own mode. */
  readonly rangeCommitments?: boolean;
  readonly segmentMaxEntries?: number;
}

/** The segments `prepareRemoval` may remove, each with the record of its checkpoint. */
function plannedRemoval(
  entries: readonly LedgerEntry[],
  boundaries: readonly { readonly point: LedgerHead; readonly name: string }[],
  policy: RecordPolicy | undefined,
  at: string,
  workEnds?: ReadonlyMap<string, number>,
) {
  const check = verifyLedger(entries);
  if (!check.ok) throw new Error(`Cannot remove from the evidence ledger: ${check.problem}`);
  const checkpoint = prefixCheckpoint(entries);
  let activation = checkpoint && checkpointActivation(checkpoint);
  const kept = { checkpoint, workEnds };
  const expired = expiredSegments(
    entries,
    boundaries.map(({ point }) => point),
    policy,
    at,
    kept,
  );
  const endedAgreements = agreementEndsForKeptPoints(entries, expired, at);
  const earlier = checkpoint?.record.witnessReceipts;
  const receipts = [
    ...(Array.isArray(earlier) ? earlier : []),
    ...entries.flatMap(({ record }) =>
      record.type === "witness-receipt-held" && record.producer !== "core" ? [record.receipt] : [],
    ),
  ].filter((receipt) => typeof receipt === "string");
  let index = 0;
  let recordPolicy = policyInForce([], checkpoint)?.value;
  return expired.map((point, segment) => {
    const start = index;
    while (index < entries.length && entries[index]!.seq <= point.seq) {
      const entry = entries[index++]!;
      if (isImplementationActivation(entry)) activation = entry;
    }
    recordPolicy = policyInForce(entries.slice(start, index))?.value ?? recordPolicy;
    const record = {
      type: "ledger-checkpoint",
      prunedSegments: [boundaries[segment]!.name],
      lastPrunedSeq: point.seq,
      lastPrunedHash: point.hash,
      note: "entries removed at the end of their period under the record policy",
      ...(activation ? { implementation: activation, statement: activation.statement } : {}),
      // The activation kept here can be a later one that states no policy.
      ...(recordPolicy === undefined ? {} : { recordPolicy }),
      witnessReceipts: receiptsForKeptPoint(receipts, point),
      // Once, in the last checkpoint of the removal: an interrupted one still has them all.
      ...(segment === expired.length - 1 && Object.keys(endedAgreements).length
        ? { endedAgreements }
        : {}),
    };
    return { point, record };
  });
}

/** In-memory ledger for scenarios and hosts that manage their own persistence. */
export class MemoryLedger implements EvidenceLedger {
  protected readonly list: LedgerEntry[] = [];
  private committed = false;
  private tip: LedgerHead = { seq: 0, hash: GENESIS };
  #reloaded = false;
  #policy?: RecordPolicy;
  #statesPolicy = false;
  readonly #segmentMaxEntries: number;

  /** Entries are held as one list; a segment is each run of `segmentMaxEntries` of them. */
  constructor(options: { readonly segmentMaxEntries?: number } = {}) {
    this.#segmentMaxEntries = options.segmentMaxEntries ?? DEFAULT_LEDGER_BOUNDS.segmentMaxEntries;
    if (!Number.isSafeInteger(this.#segmentMaxEntries) || this.#segmentMaxEntries < 1)
      throw new RangeError("segmentMaxEntries must be a positive safe integer");
  }

  static from(entries: readonly LedgerEntry[], options: MemoryLedgerOptions): MemoryLedger {
    if (!Array.isArray(entries))
      throw new TypeError("Corrupt ledger: expected an array of entries");
    const saved = structuredClone(entries);
    const check = verifyLedgerAtHead(saved, options?.expectedHead);
    if (!check.ok) throw new Error(`Corrupt ledger: ${check.problem}`);
    const ledger = new MemoryLedger(options);
    ledger.#reloaded = true;
    for (const entry of saved) ledger.list.push(entry);
    ledger.#statesPolicy = statesRecordPolicy(saved);
    const last = saved.at(-1);
    if (last) ledger.tip = { seq: last.seq, hash: last.hash };
    ledger.committed = last ? last.recordDigest !== undefined : (options.rangeCommitments ?? false);
    return ledger;
  }

  /** A restored chain must be paired with the state snapshot from its checkpoint. */
  get reloaded(): boolean {
    return this.#reloaded;
  }

  enableRangeCommitments(): void {
    this.committed = true;
  }

  head(): LedgerHead {
    return { ...this.tip };
  }

  append<T extends LedgerRecord>(
    record: T,
    at: string,
    statement = this.list.at(-1)?.statement,
  ): LedgerEntry {
    const entry = seal(
      this.tip.seq + 1,
      at,
      this.tip.hash,
      snapshotRecord(record),
      this.committed,
      statement,
    );
    this.list.push(entry);
    this.#statesPolicy ||= activationStatesRecordPolicy(entry);
    this.tip = { seq: entry.seq, hash: entry.hash };
    return entry;
  }

  takeBack(head: LedgerHead): void {
    this.list.length -= this.entriesSince(head).length;
    this.tip = { ...head };
  }

  entries(): readonly LedgerEntry[] {
    return this.list;
  }

  keepByPolicy(policy: RecordPolicy): void {
    this.#policy = recordPolicySchema.parse(policy);
  }

  statesRecordPolicy(): boolean {
    return this.#statesPolicy;
  }

  statedRecordPolicy(): RecordPolicy | undefined {
    return this.#statesPolicy ? statedRecordPolicy(this.list) : undefined;
  }

  prepareRemoval(
    at: string,
    statement = this.list.at(-1)?.statement,
    workEnds?: ReadonlyMap<string, number>,
  ): RecordRemoval | undefined {
    if (!this.#policy && !this.#statesPolicy)
      throw new Error("This ledger is not kept under a record policy");
    const tail = this.list.at(-1);
    if (!tail) return undefined;
    if (statement !== tail.statement)
      throw new Error("Cannot checkpoint a statement outside its activation interval");
    const size = this.#segmentMaxEntries;
    // The segment being written is never offered for removal.
    const boundaries = this.list
      .filter(({ seq }) => seq % size === 0 && seq < tail.seq)
      .map(({ seq, hash }) => ({ point: { seq, hash }, name: `segment-${seq / size}` }));
    const planned = plannedRemoval(this.list, boundaries, this.#policy, at, workEnds);
    const through = planned.at(-1)?.point;
    if (!through) return undefined;
    const last = this.list.findIndex(
      ({ seq, hash }) => seq === through.seq && hash === through.hash,
    );
    const first = this.list[0];
    for (const { record } of planned) this.append(record, at, statement);
    return {
      through,
      segments: planned.length,
      entries: last + 1,
      remove: () => {
        // A second call finds another oldest entry and must not remove anything.
        if (this.list[0] === first) this.list.splice(0, last + 1);
      },
    };
  }

  /** Entries following a known checkpoint within the loaded chain. */
  entriesSince(head: LedgerHead): readonly LedgerEntry[] {
    const firstSeq = this.list[0]?.seq ?? 1;
    if (firstSeq === 1 && head.seq === 0 && head.hash === GENESIS) return this.list.slice();
    // The kept point of a removed prefix is on the chain although its entry is gone.
    if (head.seq === firstSeq - 1 && head.hash === this.list[0]?.prev) return this.list.slice();
    const index = head.seq - firstSeq;
    const entry = this.list[index];
    if (!entry || entry.seq !== head.seq || entry.hash !== head.hash)
      throw new Error("Head is not on this ledger chain");
    return this.list.slice(index + 1);
  }
}

export interface LedgerBounds {
  readonly segmentMaxEntries: number;
  readonly maxSegments: number;
}

export const DEFAULT_LEDGER_BOUNDS: LedgerBounds = { segmentMaxEntries: 5_000, maxSegments: 40 };

/** Index of the last line feed, or -1. Indexed reads keep to the browser platform's Buffer shapes. */
function lastNewline(bytes: Uint8Array): number {
  for (let i = bytes.length - 1; i >= 0; i--) if (bytes[i] === 0x0a) return i;
  return -1;
}

export interface FileLedgerOptions extends Partial<LedgerBounds> {
  /** Format for segments created by this writer. Existing segments keep their format. */
  readonly segmentFormat?: "nquads" | "jsonl";
  /** Open a torn active segment for recovery against a separately saved head. Defaults to false. */
  readonly allowIncompleteTail?: boolean;
}

type SegmentFormat = NonNullable<FileLedgerOptions["segmentFormat"]>;
// Every block ends with the entry's own entryHash statement. Matching the
// subject and predicate keeps identical text inside a literal from closing a block.
const ENTRY_BOUNDARY =
  /^\s*<(urn:awp:record:[a-f0-9]{64})>[ \t]+<https:\/\/w3id\.org\/jeswr\/awp#entryHash>[ \t]+/;

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLedgerRecord(value: unknown): value is LedgerEntry["record"] {
  return isRecordObject(value) && typeof value.type === "string";
}

const SEALED_ROW_FIELDS = new Set([
  "seq",
  "at",
  "prev",
  "record",
  "hash",
  "recordDigest",
  "sealVersion",
  "statement",
]);

function hasUnsealedField(entry: object): boolean {
  return Object.keys(entry).some((key) => !SEALED_ROW_FIELDS.has(key));
}

function checkReadNumbers(entry: unknown, rowIndex: number): void {
  const pending = [entry];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "number") {
      const rule = readNumberRule(value);
      if (rule) throw new LedgerRowError(rowIndex, rule);
    } else if (value !== null && typeof value === "object") {
      for (const child of Array.isArray(value) ? value : Object.values(value)) pending.push(child);
    }
  }
}

function readLegacyLine(line: string, rowIndex: number): LedgerEntry {
  if (!line.trim()) throw new LedgerRowError(rowIndex, "blank JSONL row");
  let entry: unknown;
  try {
    // Validate syntax for the scanner without interpreting the parsed members yet.
    entry = JSON.parse(line);
  } catch {
    throw new LedgerRowError(rowIndex, "invalid JSON syntax");
  }
  try {
    rejectDuplicateJsonMembers(line);
  } catch {
    throw new LedgerRowError(rowIndex, "duplicate JSON member");
  }
  checkReadNumbers(entry, rowIndex);
  if (!isRecordObject(entry) || !isLedgerRecord(entry.record))
    throw new LedgerRowError(rowIndex, "Stored ledger entries require a record");
  if (hasUnsealedField(entry)) throw new LedgerRowError(rowIndex, "unsealed top-level field");
  if (
    typeof entry.seq !== "number" ||
    !Number.isSafeInteger(entry.seq) ||
    entry.seq < 1 ||
    typeof entry.hash !== "string" ||
    !entry.hash
  )
    throw new LedgerRowError(rowIndex, "JSONL row has an invalid sequence or hash");
  return entry as unknown as LedgerEntry;
}

function writeLegacyLine(path: string, entry: LedgerEntry): void {
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: "utf8" });
}

function writeLegacyRecovery(path: string, entries: readonly LedgerEntry[]): void {
  writeFileDurable(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""), "wx");
}

function writeRecordBlock(path: string, entry: LedgerEntry): void {
  const lines = writeNQuads(recordEntryDataset(entry)).split("\n");
  const index = lines.findIndex((line) => ENTRY_BOUNDARY.test(line));
  if (index < 0) throw new TypeError("Missing record entry hash");
  const [hashLine] = lines.splice(index, 1);
  lines.splice(-1, 0, hashLine!);
  appendFileSync(path, lines.join("\n"), { encoding: "utf8" });
}

type SegmentRow = { entry: LedgerEntry; end: number };

function readRecordQuads(block: string, rowIndex: number) {
  try {
    return readNQuads(block);
  } catch {
    throw new LedgerRowError(rowIndex, "invalid N-Quads block");
  }
}

function readRecordBlock(block: string, graph: string, rowIndex: number): LedgerEntry {
  const dataset = readRecordQuads(block, rowIndex);
  if (dataset.countQuads(null, null, null, DataFactory.namedNode(graph)) !== dataset.size)
    throw new LedgerRowError(rowIndex, "Record block contains another graph");
  let entry: LedgerRangeEntry;
  try {
    entry = recordEntryFrom(dataset, graph);
  } catch {
    throw new LedgerRowError(rowIndex, "invalid record entry graph");
  }
  if (entry.record === null)
    throw new LedgerRowError(rowIndex, "Stored ledger entries require a record");
  checkReadNumbers(entry.record, rowIndex);
  return entry as LedgerEntry;
}

// Share decoded prefixes across short-lived ledger instances. Compare the actual
// bytes on every read; file size, mtime, and the entry's own hash are not cache keys.
const DECODED_SEGMENT_BYTES = 16 * 1024 * 1024;
const decodedSegments = new Map<string, { bytes: Buffer; rows: readonly SegmentRow[] }>();
let decodedSegmentBytes = 0;

function forgetDecodedSegment(path: string): void {
  decodedSegmentBytes -= decodedSegments.get(path)?.bytes.length ?? 0;
  decodedSegments.delete(path);
}

function rememberDecodedSegment(path: string, bytes: Buffer, rows: readonly SegmentRow[]): void {
  if (bytes.length > DECODED_SEGMENT_BYTES) return;
  decodedSegments.set(path, { bytes, rows });
  decodedSegmentBytes += bytes.length;
  for (const oldest of decodedSegments.keys()) {
    if (decodedSegmentBytes <= DECODED_SEGMENT_BYTES) break;
    forgetDecodedSegment(oldest);
  }
}

function readSegment(path: string, allowIncompleteTail = false) {
  const bytes = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  const cached = decodedSegments.get(path);
  forgetDecodedSegment(path);
  const prefix =
    cached && bytes.subarray(0, cached.bytes.length).equals(cached.bytes) ? cached : undefined;
  const suffix = bytes.subarray(prefix?.bytes.length ?? 0);
  const unterminated =
    allowIncompleteTail && suffix.length > 0 && suffix[suffix.length - 1] !== 0x0a;
  // A torn append can end inside a UTF-8 code point. The streaming decode still
  // rejects invalid bytes and leaves only an unfinished terminal code point buffered.
  const text = unterminated
    ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(suffix, { stream: true })
    : decodeLocalStoreUtf8(suffix);
  const lastLineStart = text.lastIndexOf("\n") + 1;
  if (unterminated && !text.slice(lastLineStart).trim()) decodeLocalStoreUtf8(suffix);
  const first = text.trimStart()[0];
  // Store RDF begins with a named subject (or a comment). Legacy JSON can begin with a scalar.
  const format: SegmentFormat | undefined =
    prefix || first === "<" || first === "#" ? "nquads" : text ? "jsonl" : undefined;
  const rows = prefix ? [...prefix.rows] : [];
  const offset = rows.at(-1)?.end ?? 0;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let start = 0;
  let end = 0;
  let incompleteTail = false;
  for (const line of lines) {
    end += line.length + 1;
    const incompleteLine = unterminated && end > text.length;
    if (format === "jsonl") {
      let entry: LedgerEntry;
      try {
        entry = readLegacyLine(line, rows.length);
      } catch (error) {
        if (
          !incompleteLine ||
          !line.trimStart().startsWith("{") ||
          !(error instanceof LedgerRowError) ||
          error.rule !== "invalid JSON syntax"
        )
          throw error;
        incompleteTail = true;
        break;
      }
      if (incompleteLine && Buffer.byteLength(text) !== suffix.length) decodeLocalStoreUtf8(suffix);
      rows.push({ entry, end });
      continue;
    }
    if (incompleteLine) break;
    if (!line.trim()) continue;
    const match = ENTRY_BOUNDARY.exec(line);
    if (!match?.[1]) continue;
    if (end > text.length) throw new LedgerRowError(rows.length, "Incomplete record block");
    const entry = readRecordBlock(text.slice(start, end), match[1], rows.length);
    rows.push({ entry, end: offset + end });
    start = end;
  }
  if (format === "nquads" && text.slice(start).trim()) {
    if (!allowIncompleteTail) throw new LedgerRowError(rows.length, "Incomplete record block");
    // Every newline-terminated quad in the partial block must still parse.
    const quads = readRecordQuads(text.slice(start, lastLineStart), rows.length);
    const [graph, other] = quads.getGraphs(null, null, null);
    if (
      other ||
      (graph &&
        (graph.termType !== "NamedNode" ||
          !/^urn:awp:record:[a-f0-9]{64}$/.test(graph.value) ||
          rows.some(({ entry }) => recordGraphIri(entry.hash) === graph.value)))
    )
      throw new LedgerRowError(rows.length, "Record block contains another graph");
    // The entry's own hash belongs in the terminator. A complete quad carrying
    // that hash outside the boundary marks a damaged block.
    if (graph) {
      const hash = DataFactory.literal(`sha-256:${graph.value.slice("urn:awp:record:".length)}`);
      if (quads.countQuads(graph, null, hash, graph))
        throw new LedgerRowError(rows.length, "invalid record block terminator");
    }
    incompleteTail = true;
  }
  // A saved prefix must end at a block boundary so an append can resume parsing there.
  if (format === "nquads" && start === text.length) rememberDecodedSegment(path, bytes, rows);
  return { format, rows, bytes, incompleteTail };
}

function segmentEntries({ format, rows }: ReturnType<typeof readSegment>): LedgerEntry[] {
  // The public rows must never alias the private cache, even through nested values.
  return rows.map(({ entry }) => (format === "nquads" ? structuredClone(entry) : entry));
}

/** Read one retained segment, choosing its durable format from the first non-blank byte. */
export function readLedgerSegment(path: string): LedgerEntry[] {
  return segmentEntries(readSegment(path));
}

/**
 * File-backed ledger: each append writes and fsyncs one block in the current segment.
 * Only the tail (last entry, current count and format) is kept in memory.
 */
export class FileLedger implements EvidenceLedger {
  readonly requiresTrustedCheckpoint = true;
  private last: LedgerHead | undefined;
  private updates?: { head: LedgerHead; entries: LedgerEntry[] };
  private currentCount = 0;
  private committed = false;
  private statement?: string;
  private pruningDeferred = false;
  private readonly bounds: LedgerBounds;
  private readonly segmentFormat: SegmentFormat;
  private readonly allowIncompleteTail: boolean;
  private currentFormat?: SegmentFormat;
  private incompleteTail: boolean;
  private policy?: RecordPolicy;
  /** Whether the record states a policy. Undefined until something needs to know. */
  private policyStated?: boolean;
  /** An append failed, so its row may be in the file although the head does not include it. */
  private unsettled = false;

  constructor(
    private readonly path: string,
    bounds: FileLedgerOptions = {},
  ) {
    this.bounds = { ...DEFAULT_LEDGER_BOUNDS, ...bounds };
    this.segmentFormat = bounds.segmentFormat ?? "nquads";
    this.allowIncompleteTail = bounds.allowIncompleteTail ?? false;
    const current = readSegment(path, this.allowIncompleteTail);
    this.incompleteTail = current.incompleteTail;
    this.currentFormat = current.format;
    this.currentCount = current.rows.length;
    const tail =
      current.rows.at(-1)?.entry ?? readSegment(this.segments().at(-1) ?? "").rows.at(-1)?.entry;
    if (tail) this.last = { seq: tail.seq, hash: tail.hash };
    this.committed = tail?.recordDigest !== undefined;
    this.statement = tail?.statement;
    if (!tail) this.policyStated = false;
  }

  enableRangeCommitments(): void {
    this.committed = true;
  }

  deferPruning(): void {
    this.pruningDeferred = true;
  }

  head(): LedgerHead {
    return this.last ? { seq: this.last.seq, hash: this.last.hash } : { seq: 0, hash: GENESIS };
  }

  get hasIncompleteTail(): boolean {
    return this.incompleteTail;
  }

  recoverUncommittedSuffix(head: LedgerHead): void {
    this.updates = undefined;
    const paths = [...this.segments(), this.path];
    const segments = paths.map((path) => {
      const cut = this.allowIncompleteTail || this.unsettled;
      const segment = readSegment(path, cut && path === this.path);
      const kept = segment.rows.filter(({ entry }) => entry.seq <= head.seq);
      return { path, ...segment, kept };
    });
    const prefix = segments.flatMap(({ kept }) => kept.map(({ entry }) => entry));
    const lastKept = segments.findLastIndex(({ kept }) => kept.length > 0);
    // Earlier segments stay intact, and the last RDF segment is recovered by byte prefix.
    const interleaved = segments.some(({ format, kept, rows }, index) => {
      if (index < lastKept) return kept.length !== rows.length;
      return format === "nquads" && kept.length > 0 && kept.at(-1) !== rows[kept.length - 1];
    });
    if (interleaved)
      throw new Error(
        "Cannot resume the evidence ledger at an invalid saved head: uncommitted rows precede retained rows",
      );
    if (!verifyLedgerAtHead(prefix, head).ok)
      throw new Error("Cannot resume the evidence ledger at an invalid saved head");
    this.setAsideUncommitted(
      prefix,
      segments.flatMap(({ rows, kept }) => rows.slice(kept.length).map(({ entry }) => entry)),
    );
    // Drop the newest segments first. Every intermediate state retains the saved head.
    this.currentCount = 0;
    this.currentFormat = undefined;
    for (const { path, kept, rows, bytes, format, incompleteTail } of segments.reverse()) {
      const tail = kept.at(-1);
      if (!tail) {
        rmSync(path, { force: true });
        forgetDecodedSegment(path);
        fsyncDir(dirname(this.path));
        continue;
      }
      if (format === "jsonl" || kept.length !== rows.length || incompleteTail) {
        const tmp = `${this.path}.recovery-tmp`;
        rmSync(tmp, { force: true });
        if (format === "jsonl")
          writeLegacyRecovery(
            tmp,
            kept.map(({ entry }) => entry),
          );
        else {
          const completeLines = bytes.subarray(0, lastNewline(bytes) + 1);
          writeFileDurable(tmp, decodeLocalStoreUtf8(completeLines).slice(0, tail.end), "wx");
        }
        renameSync(tmp, path);
        forgetDecodedSegment(path);
        fsyncDir(dirname(this.path));
      }
      if (path === this.path) {
        this.currentCount = kept.length;
        this.currentFormat = format;
      }
      break;
    }
    const tail = prefix.at(-1);
    this.last = tail && { seq: tail.seq, hash: tail.hash };
    this.incompleteTail = false;
    this.policyStated = statesRecordPolicy(prefix);
    this.unsettled = false;
    this.committed ||= tail?.recordDigest !== undefined;
    this.statement = tail?.statement;
  }

  /**
   * Under a record policy no written entry is deleted, so the entries that recovery takes off
   * the chain are first copied to a file beside it. Nothing here removes that file.
   */
  private setAsideUncommitted(
    prefix: readonly LedgerEntry[],
    dropped: readonly LedgerEntry[],
  ): void {
    const [first] = dropped;
    if (!first || !(this.policy || statesRecordPolicy([...prefix, ...dropped]))) return;
    const path = `${this.path}.uncommitted-${String(first.seq).padStart(6, "0")}-${digestOf(dropped).slice(8, 24)}`;
    // The name binds the content: a copy left by an interrupted recovery is this one.
    if (existsSync(path)) return;
    const tmp = `${path}.tmp`;
    rmSync(tmp, { force: true });
    writeLegacyRecovery(tmp, dropped);
    renameSync(tmp, path);
    fsyncDir(dirname(this.path));
  }

  /** Archived segment paths, oldest first. */
  segments(): string[] {
    const dir = dirname(this.path);
    const prefix = `${basename(this.path)}.seg-`;
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.startsWith(prefix))
      .sort()
      .map((f) => join(dir, f));
  }

  /**
   * Take back what a failed append left in the file, so that the next row follows the head. The
   * caller was told that the row was not written. A repeated sync proves nothing, because the
   * system can drop unwritten pages when the first one fails.
   */
  settle(): void {
    if (this.unsettled) this.recoverUncommittedSuffix(this.head());
  }

  takeBack(head: LedgerHead): void {
    // If the file cannot be changed now, the next append settles it first.
    this.last = { ...head };
    this.unsettled = true;
    this.settle();
  }

  private writeLine(entry: LedgerEntry): void {
    this.unsettled = true;
    const existed = existsSync(this.path);
    const format = this.currentFormat ?? this.segmentFormat;
    if (format === "jsonl") writeLegacyLine(this.path, entry);
    else writeRecordBlock(this.path, entry);
    const fd = openSync(this.path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (!existed) fsyncDir(dirname(this.path));
    this.last = { seq: entry.seq, hash: entry.hash };
    if (this.updates) this.updates.entries.push(structuredClone(entry));
    this.statement = entry.statement;
    if (activationStatesRecordPolicy(entry)) this.policyStated = true;
    this.currentFormat = format;
    this.currentCount++;
    this.unsettled = false;
  }

  private sealNext(record: LedgerEntry["record"], at: string, statement?: string): LedgerEntry {
    return seal(
      (this.last?.seq ?? 0) + 1,
      at,
      this.last?.hash ?? GENESIS,
      record,
      this.committed,
      statement,
    );
  }

  append<T extends LedgerRecord>(record: T, at: string, statement = this.statement): LedgerEntry {
    if (this.incompleteTail) throw new Error("Cannot append to an incomplete ledger segment");
    const snapshot = snapshotRecord(record);
    this.settle();
    if (this.currentCount >= this.bounds.segmentMaxEntries) this.rotate(at);
    const entry = this.sealNext(snapshot, at, statement);
    this.writeLine(entry);
    return entry;
  }

  private rotate(at: string): void {
    const next =
      this.segments().length === 0
        ? 1
        : Number.parseInt((this.segments().at(-1) ?? "").split(".seg-")[1] ?? "0", 10) + 1;
    renameSync(this.path, `${this.path}.seg-${String(next).padStart(6, "0")}`);
    forgetDecodedSegment(this.path);
    // The segment has moved, also when the sync fails.
    this.currentCount = 0;
    this.currentFormat = undefined;
    fsyncDir(dirname(this.path));
    if (!this.pruningDeferred) this.preparePruning(at)?.();
  }

  keepByPolicy(policy: RecordPolicy): void {
    this.policy = recordPolicySchema.parse(policy);
    this.pruningDeferred = true;
  }

  /** Reads the record at most once: a later activation is noticed when it is written. */
  statesRecordPolicy(): boolean {
    this.policyStated ??= statesRecordPolicy(this.entries());
    return this.policyStated;
  }

  statedRecordPolicy(): RecordPolicy | undefined {
    if (this.policyStated === false) return undefined;
    const entries = this.entries();
    this.policyStated ??= statesRecordPolicy(entries);
    return statedRecordPolicy(entries);
  }

  prepareRemoval(
    at: string,
    statement = this.statement,
    workEnds?: ReadonlyMap<string, number>,
  ): RecordRemoval | undefined {
    this.settle();
    if (!this.policy && !this.statesRecordPolicy())
      throw new Error("This ledger is not kept under a record policy");
    if (this.incompleteTail) throw new Error("Cannot append to an incomplete ledger segment");
    if (statement !== this.statement)
      throw new Error("Cannot checkpoint a statement outside its activation interval");
    const archived = this.segments();
    const boundaries = archived.map((path) => {
      const last = readSegment(path).rows.at(-1)?.entry;
      if (!last) throw Error("Cannot checkpoint an empty ledger segment");
      return { point: { seq: last.seq, hash: last.hash }, name: basename(path) };
    });
    const entries = this.entries();
    const planned = plannedRemoval(entries, boundaries, this.policy, at, workEnds);
    const through = planned.at(-1)?.point;
    if (!through) return undefined;
    for (const { record } of planned) this.writeLine(this.sealNext(record, at, statement));
    return {
      through,
      segments: planned.length,
      entries: entries.filter(({ seq }) => seq <= through.seq).length,
      remove: () => this.deleteSegments(archived.slice(0, planned.length)),
    };
  }

  private deleteSegments(paths: readonly string[]): void {
    this.updates = undefined;
    for (const path of paths) {
      rmSync(path, { force: true });
      forgetDecodedSegment(path);
      fsyncDir(dirname(this.path));
    }
  }

  preparePruning(at: string, statement = this.statement): (() => void) | undefined {
    this.settle();
    // A writer opened without the policy still can't break the period the agent published.
    if (this.policy || this.policyStated) return undefined;
    const archived = this.segments();
    const excess = archived.length - this.bounds.maxSegments;
    if (excess <= 0) return undefined;
    if (this.incompleteTail) throw new Error("Cannot append to an incomplete ledger segment");
    if (statement !== this.statement)
      throw new Error("Cannot checkpoint a statement outside its activation interval");
    const pruned = archived.slice(0, excess);
    const entries = this.entries();
    const check = verifyLedger(entries);
    if (!check.ok) throw new Error(`Cannot prune the evidence ledger: ${check.problem}`);
    this.policyStated ??= statesRecordPolicy(entries);
    if (this.policyStated) return undefined;
    const firstHeld = new RecordedAgreements(entries, at).firstHeldFormation02();
    let activation = checkpointedImplementation(entries);
    let index = 0;
    // Every possible retained prefix needs a checkpoint if deletion is interrupted.
    for (const path of pruned) {
      const lastPruned = readSegment(path).rows.at(-1)?.entry;
      if (!lastPruned) throw Error("Cannot checkpoint an empty ledger segment");
      if (lastPruned.seq >= firstHeld) {
        pruned.splice(pruned.indexOf(path));
        break;
      }
      while (index < entries.length && entries[index]!.seq <= lastPruned.seq) {
        const row = entries[index++]!;
        if (isImplementationActivation(row)) activation = row;
      }
      this.writeLine(
        this.sealNext(
          {
            type: "ledger-checkpoint",
            prunedSegments: [basename(path)],
            lastPrunedSeq: lastPruned.seq,
            lastPrunedHash: lastPruned.hash,
            note: "older evidence removed under the configured retention bound",
            ...(activation ? { implementation: activation } : {}),
          },
          at,
          statement,
        ),
      );
    }
    if (pruned.length) return () => this.deleteSegments(pruned);
  }

  readUpdates(head?: LedgerHead) {
    const previous = this.updates;
    const reset =
      !head || !previous || previous.head.hash !== head.hash || previous.head.seq !== head.seq;
    const entries = reset ? this.entries() : previous.entries;
    this.updates = { head: this.head(), entries: [] };
    return { entries, reset };
  }

  /** All retained entries, oldest first. By default, use the constructor's read mode. */
  entries(options?: { allowIncompleteTail?: boolean }): readonly LedgerEntry[] {
    return [
      ...this.segments().flatMap(readLedgerSegment),
      ...segmentEntries(
        readSegment(this.path, options?.allowIncompleteTail ?? this.allowIncompleteTail),
      ),
    ];
  }
}

export interface LedgerCheck {
  readonly ok: boolean;
  readonly entries: number;
  readonly firstBadSeq?: number;
  readonly firstBadIndex?: number;
  readonly problem?: string;
  /** Present when older entries were pruned under a recorded checkpoint. */
  readonly prunedThroughSeq?: number;
  readonly scope: string;
}

function isImplementationActivation(entry: LedgerRangeEntry): boolean {
  return (
    entry.sealVersion === 2 &&
    entry.record?.type === "implementation-statement" &&
    entry.record.producer !== "core" &&
    entry.record.digest === entry.statement
  );
}

function implementationContinuityProblem(
  entry: LedgerRangeEntry,
  statement: string | undefined,
): string | undefined {
  if (entry.sealVersion === undefined)
    return statement === undefined ? undefined : "legacy entry after implementation activation";
  if (entry.record?.type === "implementation-statement")
    return isImplementationActivation(entry) ? undefined : "invalid implementation activation";
  if (entry.statement !== statement) return "implementation statement is not in force";
}

/** The checkpoint that states the point the retained entries follow. */
export function prefixCheckpoint(entries: readonly LedgerEntry[]): LedgerEntry | undefined {
  const first = entries[0];
  if (!first || first.seq === 1) return undefined;
  // An interrupted removal leaves a checkpoint for a point that a later one names again. The
  // later one was written from everything the record held by then.
  return entries.findLast(
    (entry) =>
      entry?.record?.type === "ledger-checkpoint" &&
      entry.record.producer !== "core" &&
      entry.record.lastPrunedSeq === first.seq - 1 &&
      entry.record.lastPrunedHash === first.prev,
  );
}

function checkpointActivation(checkpoint: LedgerEntry): LedgerEntry | undefined {
  const value = checkpoint.record.implementation;
  if (!isRecordObject(value) || !isLedgerRecord(value.record)) return undefined;
  const entry = value as unknown as LedgerEntry;
  const end = checkpoint.record.lastPrunedSeq;
  if (
    typeof end !== "number" ||
    !Number.isSafeInteger(entry.seq) ||
    entry.seq < 1 ||
    entry.seq > end ||
    (entry.seq === end && entry.hash !== checkpoint.record.lastPrunedHash) ||
    !isImplementationActivation(entry) ||
    !validSeal(entry, 0)
  )
    return undefined;
  return entry;
}

/** Whether the kept point or a statement in the retained chain publishes a record policy. */
function statesRecordPolicy(entries: readonly LedgerEntry[]): boolean {
  return (
    policyInForce([], prefixCheckpoint(entries))?.value !== undefined ||
    entries.some(activationStatesRecordPolicy)
  );
}

function statedRecordPolicy(entries: readonly LedgerEntry[]): RecordPolicy | undefined {
  const policy = policyInForce(entries, prefixCheckpoint(entries))?.policy;
  return policy === "unreadable" ? undefined : policy;
}

/** What an agent keeps in place of an anchor receipt once older entries are removed. */
export interface KeptPoint {
  readonly point: LedgerHead;
  /** The digest of the statement in force at the point. */
  readonly statement?: string;
  readonly activation?: LedgerEntry;
  readonly witnessReceipts: readonly string[];
}

/** The kept point of a verified retained ledger, when an older part of it was removed. */
export function keptPoint(entries: readonly LedgerEntry[]): KeptPoint | undefined {
  const checkpoint = prefixCheckpoint(entries);
  if (!checkpoint) return undefined;
  const activation = checkpointActivation(checkpoint);
  const { lastPrunedSeq, lastPrunedHash, witnessReceipts } = checkpoint.record;
  return {
    point: { seq: Number(lastPrunedSeq), hash: String(lastPrunedHash) },
    ...(activation?.statement ? { statement: activation.statement, activation } : {}),
    witnessReceipts: Array.isArray(witnessReceipts) ? witnessReceipts.map(String) : [],
  };
}

/** The active implementation at the pruned boundary of a verified retained ledger. */
export function checkpointedImplementation(
  entries: readonly LedgerEntry[],
): LedgerEntry | undefined {
  const checkpoint = prefixCheckpoint(entries);
  return checkpoint && checkpointActivation(checkpoint);
}

/** Recompute the chain. Reports the first inconsistency. */
export function verifyLedger(entries: readonly LedgerEntry[]): LedgerCheck {
  const scope =
    "chain integrity of the entries present; does not establish that unrecorded events did not occur or that the tail was not truncated";
  const fail = (i: number, problem: string): LedgerCheck => ({
    ok: false,
    entries: entries.length,
    firstBadSeq: entries[i]?.seq,
    firstBadIndex: i,
    problem,
    scope,
  });
  const first = entries[0];
  let prev = GENESIS;
  let prunedThroughSeq: number | undefined;
  let statement: string | undefined;
  if (first && first.seq !== 1) {
    const cp = prefixCheckpoint(entries);
    if (!cp) return fail(0, "missing prefix without a checkpoint");
    const activation = checkpointActivation(cp);
    if (cp.record.implementation !== undefined && !activation)
      return fail(entries.indexOf(cp), "invalid checkpointed implementation activation");
    if (cp.record.statement !== undefined && cp.record.statement !== activation?.statement)
      return fail(entries.indexOf(cp), "kept statement digest differs from the kept activation");
    statement = activation?.statement;
    prev = first.prev;
    prunedThroughSeq = first.seq - 1;
  }
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || !isLedgerRecord(e.record)) return fail(i, "invalid ledger entry");
    if (hasUnsealedField(e)) return fail(i, "unsealed top-level field");
    if (e.seq !== (first?.seq ?? 1) + i) return fail(i, "sequence gap");
    if (e.prev !== prev) return fail(i, "broken link");
    if (!validSeal(e, i)) return fail(i, "hash mismatch");
    const problem = implementationContinuityProblem(e, statement);
    if (problem) return fail(i, problem);
    statement = e.statement;
    prev = e.hash;
  }
  return {
    ok: true,
    entries: entries.length,
    ...(prunedThroughSeq !== undefined ? { prunedThroughSeq } : {}),
    scope,
  };
}

/** Read and verify the retained chain when the caller has no independent head. */
export function readVerifiedLedger(ledger: EvidenceLedger): readonly LedgerEntry[] {
  const entries = ledger.entries();
  const check = verifyLedger(entries);
  if (!check.ok)
    throw new LedgerRowError(check.firstBadIndex ?? 0, check.problem ?? "invalid ledger entry");
  return entries;
}

/** Verify the retained entries against a head obtained from a trusted writer or witness. */
export function verifyLedgerAtHead(
  entries: readonly LedgerEntry[],
  head: LedgerHead | undefined,
): LedgerCheck {
  const check = verifyLedger(entries);
  if (!check.ok) return check;
  const tail = entries.at(-1);
  return head && head.seq === (tail?.seq ?? 0) && head.hash === (tail?.hash ?? GENESIS)
    ? check
    : { ...check, ok: false, problem: "record does not match a trusted head" };
}

/**
 * Brief 31 item 4: recompute a range of the chain that starts after an anchor entry. The
 * first entry must follow the anchor's sequence and link to its hash; the rest must link
 * through. The caller verifies the receipt for the anchor. `anchorStatement` is the digest
 * in that receipt: the subject's own claim, which the witness signed without checking.
 * This function shows that the entries agree with it, or with activation entries inside
 * the range. It does not show that an activation of it exists before the anchor, and it
 * checks an activation entry's form, not its signature. With no `anchorStatement`, entries
 * that name no statement pass until the first activation in the range (spec AC-10 to AC-14).
 */
export function verifyLedgerRange(
  entries: readonly LedgerRangeEntry[],
  anchor: LedgerHead,
  terminal?: LedgerHead,
  witnessedApprovals?: ReadonlySet<string>,
  anchorStatement?: string,
): LedgerCheck {
  const scope =
    "chain integrity of the entries after an attested anchor, and agreement of their statement digests with the anchor's and with activations in the range; does not establish entries before the anchor or after the last one, that the anchor's statement was activated, or that any activation is signed";
  const fail = (e: LedgerRangeEntry | undefined, problem: string): LedgerCheck => ({
    ok: false,
    entries: entries.length,
    firstBadSeq: e?.seq,
    problem,
    scope,
  });
  const tail = entries.at(-1);
  if (!tail || !terminal)
    return { ok: false, entries: entries.length, problem: "missing range terminal", scope };
  if (
    anchorStatement !== undefined &&
    (anchor.seq === 0 || !STATEMENT_DIGEST.test(anchorStatement))
  )
    return fail(entries[0], "invalid anchor implementation statement");
  let prev = anchor.hash;
  let statement = anchorStatement;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) return fail(e, "invalid ledger entry");
    if (e.seq !== anchor.seq + 1 + i) return fail(e, "sequence gap");
    if (e.prev !== prev) return fail(e, i === 0 ? "anchor link" : "broken link");
    try {
      if (
        !validSeal(e, i) &&
        !(
          e.record === null &&
          validSealHeader(e) &&
          e.recordDigest === undefined &&
          witnessedApprovals?.has(ledgerDigest(e, i))
        )
      )
        return fail(e, "hash mismatch");
    } catch (error) {
      // A range comes from another party, so a value no seal can cover is a finding.
      if (error instanceof LedgerRowError) return fail(e, error.rule);
      throw error;
    }
    const problem = implementationContinuityProblem(e, statement);
    if (problem) return fail(e, problem);
    statement = e.statement;
    prev = e.hash;
  }
  if (terminal.seq !== tail.seq || terminal.hash !== tail.hash)
    return fail(tail, "range does not match its terminal");
  return { ok: true, entries: entries.length, scope };
}
