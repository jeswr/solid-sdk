// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { ChatRedactionIssue, ChatRepairReset } from "./chat-writer.js";
import { sanitizeText } from "./iri.js";
import { storeToTurtle } from "./reconcile.js";
import {
  hasUnprovenTies,
  independentRedactions,
  MARKERS,
  redactSecretFields,
  redactSecrets,
} from "./redact.js";
import { RDF, XSD } from "./vocab.js";

/** Only the title has an empty ID, role and instant. Rows are sorted by instant, then ID. */
export interface RepairField {
  id: string;
  role: string;
  createdAt: string;
  text: string;
  etag?: string;
  bodyHash?: string;
}

export class RedactionIssueError extends Error {
  constructor(
    readonly issue: ChatRedactionIssue,
    readonly resource?: string,
  ) {
    super(`Chat redaction migration: ${issue}`);
  }
}

function requireRecovery(condition: unknown): asserts condition {
  if (!condition) throw new RedactionIssueError("unconverged");
}

const encoder = new TextEncoder();
export async function digest(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function derivedMessageId(role: string, text: string, createdAt: string) {
  return digest(JSON.stringify([role, text, createdAt]));
}

function compareFields(a: RepairField, b: RepairField) {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function labels(fields: readonly RepairField[]) {
  let label = 0;
  return fields.map((field, i) => {
    if (field.createdAt !== fields[i - 1]?.createdAt) label++;
    return label;
  });
}

/** Only exclude an actual redacted sibling. Two marked originals still need their
 * mutual joins. Index matches by role, instant and text, even in oversized runs. */
function redactStored(fields: readonly RepairField[]) {
  const groups = labels(fields);
  const redact = (indices: number[]) =>
    redactSecretFields(
      indices.map((i) => (fields[i] as RepairField).text),
      indices.map((i) => groups[i] as number),
    );
  const all = fields.map((_, i) => i);
  const suspects = new Set(
    all.filter((i) => {
      const { text } = fields[i] as RepairField;
      return (
        (groups[i] === groups[i - 1] || groups[i] === groups[i + 1]) &&
        text.includes("[REDACTED") &&
        redactSecrets(text) === text
      );
    }),
  );
  if (!suspects.size) return redact(all);
  const rest = all.filter((i) => !suspects.has(i));
  const key = (i: number, text: string) => `${groups[i]}\n${fields[i]?.role}\n${text}`;
  const copies = new Set(redact(rest).map((text, at) => key(rest[at] as number, text)));
  const kept = all.filter(
    (i) => !suspects.has(i) || !copies.has(key(i, (fields[i] as RepairField).text)),
  );
  const result = fields.map((f) => f.text);
  for (const [at, text] of redact(kept).entries()) result[kept[at] as number] = text;
  return result;
}

// A constant number of whole-conversation checks. A move has TWO observable states:
// its redacted copy coexists with the original until the conditional DELETE lands.
const MAX_DIRECT_STEPS = 4;
function recoverablePrefixes(before: RepairField[], targets: RepairField[], changes: number[]) {
  const steps = changes.reduce((n, i) => n + (before[i]?.id === targets[i]?.id ? 1 : 2), 0);
  if (steps > MAX_DIRECT_STEPS) {
    // No snapshots per change. With stable resource identities and independent
    // redactions, every prefix is recoverable in any order.
    return (
      steps === changes.length &&
      independentRedactions(
        before.map((f) => f.text),
        targets.map((f) => f.text),
        labels(before),
      )
    );
  }
  const current = new Map(before.map((f) => [f.id, f]));
  const expected = new Map(before.map((f, i) => [f.id, targets[i]?.text]));
  for (const target of targets) expected.set(target.id, target.text);
  const recovers = () => {
    const state = [...current.values()].sort(compareFields);
    return (
      !hasUnprovenTies(labels(state)) &&
      redactStored(state).every((text, i) => text === expected.get((state[i] as RepairField).id))
    );
  };
  for (const [position, i] of changes.entries()) {
    const source = before[i] as RepairField;
    const target = targets[i] as RepairField;
    current.set(target.id, target);
    if (source.id !== target.id) {
      if (!recovers()) return false;
      current.delete(source.id);
    }
    if (position + 1 < changes.length && !recovers()) return false;
  }
  return true;
}

/** Source hashes bind edits to the original bytes. Only the old wire format
 * depends on the original ETag. Results ignore server-assigned validators. */
function fieldHash(f: RepairField, binding?: string) {
  return digest(JSON.stringify([f.id, f.role, f.createdAt, f.text, binding ?? null]));
}

export async function resultHash(scope: string, fields: RepairField[]) {
  const hashes: string[] = [];
  for (const f of fields) hashes.push(await fieldHash(f));
  return digest(JSON.stringify([scope, hashes]));
}

// Keep the recovery resource below the MCP RDF reader's byte/term limits. The
// serializer and parser also have independent bounds on their transient inputs.
export const MAX_RECOVERY_BYTES = 256 * 1024;
const MAX_INSTRUCTIONS = 32768;
const LEGACY = "archive-redaction-v1";
const VERSION = "archive-redaction-v2";
export const IDLE = `${LEGACY} complete`;
const RESET_VERSION = "archive-redaction-reset-v1";
const VALUE = `${RDF}value`;

// Short ID hashes classify possible additions, never authorize an edit. A
// collision can only include an extra row in the full SHA-256 comparison and
// cause refusal. Include both ends of moves, even while both copies coexist.
const TAG_LENGTH = 16;
async function tag(scope: string, id: string) {
  return (await digest(JSON.stringify([scope, id]))).slice(0, TAG_LENGTH);
}

async function membership(scope: string, before: RepairField[], targets: RepairField[]) {
  const ids = new Set(before.map((f) => f.id));
  for (const target of targets) ids.add(target.id);
  requireRecovery(ids.size * TAG_LENGTH <= MAX_RECOVERY_BYTES);
  const tags = [];
  for (const id of ids) tags.push(await tag(scope, id));
  return tags.join("");
}

/** Monotone [start,end) pairs from this very field, interspersed
 * with negative references to the fixed marker vocabulary. No URLs, plaintext,
 * raw ETags, target text or arbitrary substitutions come from a recovery record. */
function encodeEdits(raw: string, target: string, limit: number): number[] {
  const source = sanitizeText(raw);
  const edits: number[] = [];
  let cursor = 0;
  let start = 0;
  const copy = (end: number) => {
    if (start === end) return;
    const at = source.indexOf(target.slice(start, end), cursor);
    requireRecovery(at >= 0);
    cursor = at + end - start;
    edits.push(at, cursor);
  };
  for (let at = 0; at < target.length; at++) {
    if (target[at] !== "[") continue;
    const marker = MARKERS.findIndex((m) => target.startsWith(m, at));
    if (marker < 0) continue;
    copy(at);
    edits.push(-marker - 1);
    requireRecovery(edits.length <= limit);
    at += (MARKERS[marker] as string).length - 1;
    start = at + 1;
  }
  copy(target.length);
  requireRecovery(edits.length <= limit);
  return edits;
}

function applyEdits(raw: string, edits: number[]): string {
  const source = sanitizeText(raw);
  const parts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < edits.length; i++) {
    const start = edits[i] as number;
    if (start < 0) {
      const marker = MARKERS[-start - 1];
      requireRecovery(marker !== undefined);
      parts.push(marker);
    } else {
      const end = edits[++i] as number;
      requireRecovery(start >= cursor && start < end && end <= source.length);
      parts.push(source.slice(start, end));
      cursor = end;
    }
  }
  return parts.join("");
}

function decode(value: string) {
  const record: unknown = JSON.parse(value);
  const hash = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  requireRecovery(Array.isArray(record));
  const [version, expected, unverified, entries, tags, fullSource] = record;
  const legacy = version === LEGACY && record.length === 4;
  const reset = version === RESET_VERSION;
  const compact = reset && record.length === 3;
  requireRecovery(hash(expected) && typeof unverified === "boolean");
  const members = new Set<string>();
  const edits = new Map<string, number[]>();
  if (compact)
    return { expected, unverified, edits, legacy, members, fullSource: false, reset, compact };
  requireRecovery(
    legacy ||
      (record.length === 6 &&
        (reset ? fullSource === false : version === VERSION && typeof fullSource === "boolean")),
  );
  if (!legacy) {
    requireRecovery(
      typeof tags === "string" && tags.length % TAG_LENGTH === 0 && /^[0-9a-f]+$/.test(tags),
    );
    for (let i = 0; i < tags.length; i += TAG_LENGTH) members.add(tags.slice(i, i + TAG_LENGTH));
  }
  requireRecovery(Array.isArray(entries) && (entries.length || reset));
  let remaining = MAX_INSTRUCTIONS;
  for (const entry of entries) {
    requireRecovery(Array.isArray(entry) && entry.length === 2);
    const [id, script] = entry;
    requireRecovery(
      hash(id) && !edits.has(id) && Array.isArray(script) && script.every(Number.isSafeInteger),
    );
    remaining -= script.length;
    requireRecovery(remaining >= 0);
    // Check the wire grammar even for edits already committed on a previous run.
    let cursor = 0;
    for (let at = 0; at < script.length; at++) {
      const start = script[at];
      if (start < 0) requireRecovery(-start <= MARKERS.length);
      else {
        const end = script[++at];
        requireRecovery(cursor <= start && start < end);
        cursor = end;
      }
    }
    edits.set(id, script);
  }
  return {
    expected,
    unverified,
    edits,
    legacy,
    members,
    fullSource: fullSource === true,
    reset,
    compact,
  };
}

function readAudit(raw: string): ChatRepairReset[] {
  const audit: unknown = JSON.parse(raw);
  const hash = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  requireRecovery(Array.isArray(audit) && audit.length > 0);
  for (const entry of audit) {
    requireRecovery(
      entry &&
        Object.keys(entry).length === 5 &&
        entry.action === "reset" &&
        typeof entry.at === "string" &&
        new Date(entry.at).toISOString() === entry.at &&
        hash(entry.ownerHash) &&
        hash(entry.previousHash) &&
        hash(entry.sourceHash),
    );
  }
  return audit;
}

/** The optional second literal is the reset history. Its exact shape is
 * checked before carrying it forward across replans, completion and reuse. */
export function readRecoveryRecord(url: string, dataset: DatasetCore) {
  requireRecovery(
    (dataset.size === 1 || dataset.size === 2) &&
      dataset.match(null, null, null, DataFactory.defaultGraph()).size === dataset.size,
  );
  const literal = (fragment: string) =>
    OptionalFrom.subjectPredicate(
      new TermWrapper(`${url}#${fragment}`, dataset, DataFactory),
      VALUE,
      (term) => {
        requireRecovery(term.termType === "Literal" && term.datatype.value === `${XSD}string`);
        return LiteralAs.string(term);
      },
    );
  const value = literal("it");
  const resets = literal("resets");
  requireRecovery(value !== undefined && dataset.size === (resets === undefined ? 1 : 2));
  // Only recognized programs can be replaced, even on explicit reset.
  if (value !== IDLE) requireRecovery(!decode(value).reset || resets !== undefined);
  return { value, audit: resets === undefined ? [] : readAudit(resets) };
}

export function readRecoveryValue(url: string, dataset: DatasetCore) {
  return readRecoveryRecord(url, dataset).value;
}

export async function recoveryTurtle(
  url: string,
  value: string,
  audit: readonly ChatRepairReset[] = [],
) {
  const store = new Store();
  OptionalAs.object(
    new TermWrapper(`${url}#it`, store, DataFactory),
    VALUE,
    value,
    LiteralFrom.string,
  );
  if (audit.length)
    OptionalAs.object(
      new TermWrapper(`${url}#resets`, store, DataFactory),
      VALUE,
      JSON.stringify(audit),
      LiteralFrom.string,
    );
  const turtle = await storeToTurtle(store);
  requireRecovery(encoder.encode(turtle).length <= MAX_RECOVERY_BYTES);
  return turtle;
}

async function project(
  url: string,
  before: RepairField[],
  after: string[],
  captureWritten: boolean,
) {
  const changes = before.flatMap((f, i) => (f.text === after[i] ? [] : [i])).reverse();
  const targets = [...before];
  const original = new Map(before.map((f) => [f.id, f]));
  const projected = new Map(original);
  requireRecovery(projected.size === before.length);
  const changing = new Set(changes.map((i) => before[i]?.id));
  for (const i of changes) {
    const f = before[i] as RepairField;
    const text = after[i] as string;
    // Outside capture, even stale hash names pre-dating text normalization
    // are digest moves. Capture uses hash-shaped source IDs as well.
    const identity = (body: string) => derivedMessageId(f.role, body, f.createdAt);
    const move =
      /^[a-f0-9]{64}$/.test(f.id) && (!captureWritten || (await identity(f.text)) === f.id);
    const target = { ...f, text, id: move ? await identity(text) : f.id };
    if (move) {
      // A later message may already have vacated the destination in this
      // projection. Its original bytes must never be mistaken for a replay.
      const copy = original.get(target.id) ?? projected.get(target.id);
      if (
        changing.has(target.id) ||
        (copy && (copy.text !== text || copy.role !== f.role || copy.createdAt !== f.createdAt))
      )
        throw new RedactionIssueError("copy-mismatch", `${url}m-${f.id}.ttl`);
      projected.delete(f.id);
    }
    projected.set(target.id, target);
    targets[i] = target;
  }
  return { targets, changes, final: [...projected.values()].sort(compareFields) };
}

/** Reconstruct the committed result first. Re-running detection on the partial
 * archive can lose context or remove unrelated text. Only after the full old
 * projection matches can additional messages participate in a new redaction. */
async function resume(
  url: string,
  scope: string,
  before: RepairField[],
  captureWritten: boolean,
  pending: ReturnType<typeof decode>,
) {
  // If a full reset record would exceed the size budget, a proven direct
  // sequence can still check the complete committed result on every restart.
  if (pending.compact) {
    const projected = await project(url, before, redactStored(before), captureWritten);
    requireRecovery((await resultHash(scope, projected.final)) === pending.expected);
    requireRecovery(recoverablePrefixes(before, projected.targets, projected.changes));
    return { ...projected, unverified: pending.unverified, replan: false, fullSource: false };
  }
  const after = [];
  for (const f of before) {
    const edits = pending.edits.get(await fieldHash(f, pending.legacy ? f.etag : f.bodyHash));
    after.push(edits ? applyEdits(f.text, edits) : f.text);
  }
  const projected = await project(url, before, after, captureWritten);
  const original: RepairField[] = [];
  const additions = new Set<string>();
  for (const f of projected.final) {
    if (pending.legacy || pending.members.has(await tag(scope, f.id))) original.push(f);
    else additions.add(f.id);
  }
  requireRecovery((await resultHash(scope, original)) === pending.expected);
  // Replacement plans contain only outstanding edits. Once context was lost,
  // matching all remaining edits can never prove we have the raw input again.
  const fullSource = pending.fullSource && projected.changes.length === pending.edits.size;
  if (!additions.size)
    return { ...projected, unverified: pending.unverified, replan: false, fullSource };

  requireRecovery(redactStored(original).every((text, i) => text === original[i]?.text));
  // Keep both sides of each new boundary visible in this pass. Redacting the
  // appended side first could hide a split token's still-plain left half.
  const combined = redactStored(projected.final);
  const byId = new Map(projected.final.map((f, i) => [f.id, combined[i] as string]));
  // Before the first rewrite the original context is still available. Check
  // new fields against it too, in case an earlier raw opener covers a new
  // continuation. Once fields have landed a missing END can make this pass
  // swallow unrelated replies. Use the verified repaired context in that case.
  if (fullSource) {
    const raw = redactStored(before);
    for (const [i, f] of before.entries()) {
      if (additions.has(f.id) && raw[i] !== f.text) byId.set(f.id, raw[i] as string);
    }
  }
  // Compose the two edits back onto the actual resources. A digest original
  // and its temporary redacted copy share one logical destination.
  const texts = projected.targets.map((target) => byId.get(target.id) as string);
  return {
    ...(await project(url, before, texts, captureWritten)),
    unverified: pending.unverified || unverifiedOrder(projected.final, pending.reset),
    replan: true,
    fullSource,
  };
}

function unverifiedOrder(fields: RepairField[], reset: boolean) {
  // A reset cannot establish the original ordering of even a small tie.
  return reset
    ? fields.some((f, i) => f.createdAt === fields[i - 1]?.createdAt)
    : hasUnprovenTies(labels(fields));
}

/** A fresh owner-approved baseline always needs a committed result, even for
 * direct or zero-edit repairs. Prefer the regular scripts for append support. */
export async function planReset(
  url: string,
  scope: string,
  before: RepairField[],
  captureWritten: boolean,
  audit: readonly ChatRepairReset[],
) {
  const { targets, changes, final } = await project(
    url,
    before,
    redactStored(before),
    captureWritten,
  );
  requireRecovery(redactStored(final).every((text, i) => text === final[i]?.text));
  const unverified = unverifiedOrder(before, true);
  const expected = await resultHash(scope, final);
  const plan = { targets, changes, unverified, expected };
  try {
    const value = await program(scope, before, plan, false, RESET_VERSION);
    await recoveryTurtle(`${url}_redaction.ttl`, value, audit);
    return { ...plan, value };
  } catch (error) {
    if (!(error instanceof RedactionIssueError) || !recoverablePrefixes(before, targets, changes))
      throw error;
    return { ...plan, value: JSON.stringify([RESET_VERSION, expected, unverified]) };
  }
}

/** Dry and live runs share the projection, fixed-point and record size checks. */
export async function planRepair(
  url: string,
  scope: string,
  before: RepairField[],
  captureWritten: boolean,
  value?: string,
) {
  const pending = value !== undefined && value !== IDLE ? decode(value) : undefined;
  const { targets, changes, final, unverified, replan, fullSource } = pending
    ? await resume(url, scope, before, captureWritten, pending)
    : {
        ...(await project(url, before, redactStored(before), captureWritten)),
        unverified: hasUnprovenTies(labels(before)),
        replan: false,
        fullSource: true,
      };
  const direct = { targets, changes, unverified };
  if (!changes.length && !pending) return direct;
  requireRecovery(redactStored(final).every((text, i) => text === final[i]?.text));
  if (!pending && recoverablePrefixes(before, targets, changes)) return direct;

  if (pending && !replan) return { ...direct, expected: pending.expected, value: value as string };
  const expected = await resultHash(scope, final);
  if (!changes.length) return { ...direct, expected, value: value as string };
  const valueNext = await program(
    scope,
    before,
    { ...direct, expected },
    fullSource,
    pending?.reset ? RESET_VERSION : VERSION,
  );
  return { ...direct, expected, value: valueNext };
}

async function program(
  scope: string,
  before: RepairField[],
  plan: { targets: RepairField[]; changes: number[]; unverified: boolean; expected: string },
  fullSource: boolean,
  version: string,
) {
  const { targets, changes, expected, unverified } = plan;
  const members = await membership(scope, before, targets);
  const entries: [string, number[]][] = [];
  let remaining = MAX_INSTRUCTIONS;
  for (const i of changes) {
    requireRecovery(entries.length < MAX_RECOVERY_BYTES / 64);
    const f = before[i] as RepairField;
    const text = (targets[i] as RepairField).text;
    const script = encodeEdits(f.text, text, remaining);
    requireRecovery(applyEdits(f.text, script) === text);
    remaining -= script.length;
    entries.push([await fieldHash(f, f.bodyHash), script]);
  }
  return JSON.stringify([version, expected, unverified, entries, members, fullSource]);
}
