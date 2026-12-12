// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import { LiteralAs, LiteralFrom, OptionalAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { ChatRedactionIssue } from "./chat-writer.js";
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
async function digest(value: string): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(value));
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

/** Hash one field at a time, never concatenate the transcript. Source hashes bind
 * edits to the original ETag. A result hash ignores server-assigned replacement tags. */
function fieldHash(f: RepairField, source = false) {
  return digest(JSON.stringify([f.id, f.role, f.createdAt, f.text, source ? f.etag : null]));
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
const VERSION = "archive-redaction-v1";
export const IDLE = `${VERSION} complete`;
const VALUE = `${RDF}value`;

/** Wire format v1: monotone [start,end) pairs from this very field, interspersed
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
  requireRecovery(Array.isArray(record) && record.length === 4 && record[0] === VERSION);
  const [, expected, unverified, entries] = record;
  requireRecovery(
    hash(expected) && typeof unverified === "boolean" && Array.isArray(entries) && entries.length,
  );
  const edits = new Map<string, number[]>();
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
  return { expected, unverified, edits };
}

export function readRecoveryValue(url: string, dataset: DatasetCore) {
  requireRecovery(
    dataset.size === 1 && dataset.match(null, null, null, DataFactory.defaultGraph()).size === 1,
  );
  const doc = new TermWrapper(`${url}#it`, dataset, DataFactory);
  const value = OptionalFrom.subjectPredicate(doc, VALUE, (term) => {
    requireRecovery(term.termType === "Literal" && term.datatype.value === `${XSD}string`);
    return LiteralAs.string(term);
  });
  requireRecovery(value !== undefined);
  return value;
}

export async function recoveryTurtle(url: string, value: string) {
  const store = new Store();
  OptionalAs.object(
    new TermWrapper(`${url}#it`, store, DataFactory),
    VALUE,
    value,
    LiteralFrom.string,
  );
  const turtle = await storeToTurtle(store);
  requireRecovery(encoder.encode(turtle).length <= MAX_RECOVERY_BYTES);
  return turtle;
}

/** Preflight is identical for dry and live runs. On resume, reconstruct only the
 * outstanding edits. The complete projected archive (including moved and merged IDs)
 * must still have exactly the committed hash and be stable under a fresh redaction. */
export async function planRepair(
  url: string,
  scope: string,
  before: RepairField[],
  captureWritten: boolean,
  value?: string,
) {
  const pending = value !== undefined && value !== IDLE ? decode(value) : undefined;
  const after = pending ? [] : redactStored(before);
  if (pending) {
    for (const f of before) {
      const edits = pending.edits.get(await fieldHash(f, true));
      after.push(edits ? applyEdits(f.text, edits) : f.text);
    }
  }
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
  const unverified = pending?.unverified ?? hasUnprovenTies(labels(before));
  const direct = { targets, changes, unverified };
  if (!changes.length && !pending) return direct;
  const final = [...projected.values()].sort(compareFields);
  requireRecovery(redactStored(final).every((text, i) => text === final[i]?.text));
  if (!pending && recoverablePrefixes(before, targets, changes)) return direct;

  const expected = await resultHash(scope, final);
  if (pending) {
    requireRecovery(expected === pending.expected);
    return { ...direct, expected, value: value as string };
  }
  const entries: [string, number[]][] = [];
  let remaining = MAX_INSTRUCTIONS;
  for (const i of changes) {
    requireRecovery(entries.length < MAX_RECOVERY_BYTES / 64);
    const f = before[i] as RepairField;
    const script = encodeEdits(f.text, after[i] as string, remaining);
    requireRecovery(applyEdits(f.text, script) === after[i]);
    remaining -= script.length;
    entries.push([await fieldHash(f, true), script]);
  }
  return { ...direct, expected, value: JSON.stringify([VERSION, expected, unverified, entries]) };
}
