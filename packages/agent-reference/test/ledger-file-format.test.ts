// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6 (Review round 7)
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import {
  FileLedger,
  LEDGER_GENESIS,
  type LedgerEntry,
  LedgerRowError,
  MemoryLedger,
  readLedgerSegment,
  verifyLedgerAtHead,
  verifyLedgerRange,
} from "../src/store/ledger.js";

const now = "2026-11-20T09:00:00Z";
const temp = (run: (path: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "record-format-"));
  try {
    run(join(dir, "record.jsonl"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

it("writes N-Quads blocks ending with the entry hash and reopens at the same head", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    const first = ledger.append({ type: "event", value: [4, 2, 4] }, now);
    const second = ledger.append({ type: "event", value: null }, now);
    const text = readFileSync(path, "utf8");
    expect(text).toMatch(/^<urn:awp:/);
    expect(text.trimEnd().split("\n").at(-1)).toContain("#entryHash>");
    const reopened = new FileLedger(path);
    expect(readLedgerSegment(path)).toEqual([first, second]);
    expect(reopened.entries()).toEqual([first, second]);
    expect(reopened.head()).toEqual(ledger.head());
    expect(verifyLedgerAtHead(reopened.entries(), ledger.head()).ok).toBe(true);
  }));

it("appends several records together or none of them", () =>
  temp((path) => {
    const good = { type: "event", value: 1 };
    const bad = { type: "event", value: Number.NaN };
    for (const ledger of [
      new MemoryLedger(),
      new FileLedger(`${path}.nq`, { segmentMaxEntries: 3 }),
      new FileLedger(`${path}.jsonl`, { segmentMaxEntries: 3, segmentFormat: "jsonl" }),
    ]) {
      expect(() => ledger.appendAll([good, bad], now)).toThrow(TypeError);
      expect(ledger.entries()).toEqual([]);
      const first = ledger.append(good, now);
      // The failure is taken back in the segment that holds an entry, and after a rotation.
      for (const count of [3, 5]) {
        const head = ledger.head();
        expect(() => ledger.appendAll([good, good, bad], now)).toThrow(TypeError);
        expect(ledger.head()).toEqual(head);
        expect(ledger.entries().at(-1)?.hash).toBe(head.hash);
        ledger.appendAll([good, good], now);
        expect(ledger.entries()).toHaveLength(count);
        expect(verifyLedgerAtHead(ledger.entries(), ledger.head()).ok).toBe(true);
      }
      expect(ledger.entries()[0]).toEqual(first);
    }
    for (const name of [`${path}.nq`, `${path}.jsonl`])
      expect(new FileLedger(name).head().seq).toBe(5);
  }));

it("reuses only byte-identical prefixes and keeps decoded rows private", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    const first = ledger.append({ type: "event", values: ["évidence"] }, now);
    const firstBytes = readFileSync(path, "utf8");
    const [read] = readLedgerSegment(path);
    (read?.record.values as string[])[0] = "changed by caller";
    const second = ledger.append({ type: "event", value: 2 }, now);
    expect(new FileLedger(path).entries()).toEqual([first, second]);

    const trusted = ledger.head();
    const { atime, mtime, size } = statSync(path);
    const complete = readFileSync(path, "utf8");
    const tampered = complete.replace('"évidence"', '"évidenca"');
    writeFileSync(path, tampered);
    utimesSync(path, atime, mtime);
    expect(statSync(path).size).toBe(size);
    const reopened = new FileLedger(path);
    expect(reopened.head()).toEqual(trusted);
    expect(verifyLedgerAtHead(reopened.entries(), trusted)).toMatchObject({
      ok: false,
      firstBadSeq: first.seq,
      problem: "hash mismatch",
    });

    writeFileSync(path, complete);
    expect(readLedgerSegment(path)).toEqual([first, second]);
    ledger.append({ type: "uncommitted" }, now);
    ledger.recoverUncommittedSuffix(trusted);
    expect(readFileSync(path, "utf8")).toBe(complete);

    writeFileSync(path, firstBytes);
    const retained = readLedgerSegment(path);
    expect(retained).toEqual([first]);
    expect(verifyLedgerAtHead(retained, trusted).ok).toBe(false);
  }));

it.each(["jsonl", "nquads"] as const)("refuses invalid UTF-8 in a %s segment", (segmentFormat) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat });
    const first = ledger.append({ type: "event" }, now);
    const prefix = readFileSync(path);
    expect(readLedgerSegment(path)).toEqual([first]);
    // N-Quads can reuse the already validated prefix when reading the new entry.
    ledger.append({ type: "event", value: "value-\ufffd" }, now);
    const suffix = readFileSync(path).subarray(prefix.length);
    const replacement = Buffer.from("\ufffd");
    const index = suffix.indexOf(replacement);
    expect(index).toBeGreaterThanOrEqual(0);
    writeFileSync(
      path,
      Buffer.concat([
        prefix,
        suffix.subarray(0, index),
        Buffer.from([0xff]),
        suffix.subarray(index + replacement.length),
      ]),
    );

    expect(() => readLedgerSegment(path)).toThrow(/utf-8/i);
    expect(() => new FileLedger(path)).toThrow(/utf-8/i);
  }));

it("keeps a legacy checkpointed segment in JSONL until rotation", () =>
  temp((path) => {
    for (const suffix of ["", ".seg-000002"])
      cpSync(
        new URL("fixtures/legacy/ledger-v1/record.jsonl" + suffix, import.meta.url),
        path + suffix,
      );
    const original = readFileSync(path, "utf8");
    const ledger = new FileLedger(path, { segmentMaxEntries: 3, maxSegments: 4 });
    const fixtureHead = {
      seq: 6,
      hash: "sha-256:d3317aeb5064a90a6aaf96407217ba67da43fd6b2a3fac03aae7659cd2e5a58e",
    };
    expect(ledger.head()).toEqual(fixtureHead);
    expect(verifyLedgerAtHead(ledger.entries(), fixtureHead)).toMatchObject({
      ok: true,
      prunedThroughSeq: 2,
    });
    ledger.append({ type: "event", value: 7 }, now);
    const extended = readFileSync(path, "utf8");
    expect(extended.startsWith(original + "{")).toBe(true);
    ledger.append({ type: "event", value: 8 }, now);
    expect(readFileSync(path + ".seg-000003", "utf8")).toBe(extended);
    expect(readFileSync(path, "utf8")).toMatch(/^<urn:awp:/);
    const reopened = new FileLedger(path);
    expect(reopened.entries()).toEqual(ledger.entries());
    expect(verifyLedgerAtHead(reopened.entries(), ledger.head()).ok).toBe(true);
  }));

it("recovers a saved prefix across both formats and preserves the prefix bytes", () =>
  temp((path) => {
    const legacy = new FileLedger(path, { segmentFormat: "jsonl" });
    legacy.append({ type: "event" }, now);
    const bytes = readFileSync(path);
    const saved = legacy.head();
    const ledger = new FileLedger(path, { segmentMaxEntries: 2 });
    ledger.append({ type: "uncommitted" }, now);
    ledger.append({ type: "uncommitted" }, now);
    expect(readFileSync(path, "utf8")).toMatch(/^<urn:awp:/);
    expect(() => ledger.recoverUncommittedSuffix({ ...saved, hash: "wrong" })).toThrow(
      "invalid saved head",
    );
    ledger.recoverUncommittedSuffix(saved);
    expect(readFileSync(path + ".seg-000001")).toEqual(bytes);
    expect(ledger.head()).toEqual(saved);
    ledger.append({ type: "replacement" }, now);
    expect(verifyLedgerAtHead(ledger.entries(), ledger.head()).ok).toBe(true);
  }));

it.each(["false", "null", "[]", '"entry"', "0"])("rejects %s as the first JSONL entry", (line) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    const first = ledger.append({ type: "event", value: 1 }, now);
    const last = ledger.append({ type: "event", value: 2 }, now);
    const saved = ledger.head();
    const tampered = { ...last, record: { ...last.record, value: 3 } };
    writeFileSync(path, `${line}\n${JSON.stringify(first)}\n${JSON.stringify(tampered)}\n`);

    expect(() => verifyLedgerAtHead(ledger.entries(), saved)).toThrow(
      "Stored ledger entries require a record",
    );
  }));

it("rejects an overflowing JSONL number in place of a sealed null", () =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    ledger.append({ type: "event", value: [null] }, now);
    const saved = ledger.head();
    const valid = readFileSync(path, "utf8");
    writeFileSync(path, valid.replace("[null]", "[1e400]"));

    expect(() => readLedgerSegment(path)).toThrow("non-finite number");
    expect(() => verifyLedgerAtHead(ledger.entries(), saved)).toThrow("non-finite number");
  }));

it.each([false, true])("rejects non-finite hash inputs with commitments set to %s", (committed) => {
  const ledger = new MemoryLedger();
  if (committed) ledger.enableRangeCommitments();
  const entry = ledger.append({ type: "event", value: [null] }, now);
  const tampered = { ...entry, record: { ...entry.record, value: [Infinity] } };
  expect(() => verifyLedgerAtHead([tampered], ledger.head())).toThrow("non-finite number");
});

it.each([NaN, Infinity, -Infinity])("refuses to seal a record containing %s", (value) =>
  temp((path) => {
    const file = new FileLedger(path, { segmentFormat: "jsonl", segmentMaxEntries: 1 });
    const memory = new MemoryLedger();
    file.append({ type: "event" }, now);
    const bytes = readFileSync(path);
    const saved = file.head();
    const record = { type: "event", nested: { values: [value] } };
    expect(() => file.append(record, now)).toThrow("non-finite number");
    expect(() => memory.append(record, now)).toThrow("non-finite number");
    expect(file.head()).toEqual(saved);
    expect(file.segments()).toEqual([]);
    expect(readFileSync(path)).toEqual(bytes);
    expect(memory.head()).toEqual(LEDGER_GENESIS);
  }));

it.each(["\n", " \t\n"])("rejects a blank JSONL row between sealed entries (%j)", (blank) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    ledger.append({ type: "event", value: 1 }, now);
    ledger.append({ type: "event", value: 2 }, now);
    const saved = ledger.head();
    const valid = readFileSync(path, "utf8");
    expect(verifyLedgerAtHead(ledger.entries(), saved).ok).toBe(true);
    writeFileSync(path, valid.replace("\n", `\n${blank}`));

    expect(() => verifyLedgerAtHead(ledger.entries(), saved)).toThrow("blank JSONL row");
  }));

it.each(["head", "range"])("rejects a missing row during %s verification", (mode) =>
  temp((path) => {
    const ledger = new FileLedger(path);
    const entry = ledger.append({ type: "event" }, now);
    const rows: LedgerEntry[] = [];
    rows[1] = entry;
    const result =
      mode === "head"
        ? verifyLedgerAtHead(rows, ledger.head())
        : verifyLedgerRange(rows, LEDGER_GENESIS, ledger.head());
    expect(result.ok).toBe(false);
  }));

it.each(["before", "between"])("rejects a non-entry JSONL line %s retained entries", (position) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    const first = ledger.append({ type: "event", value: 1 }, now);
    const second = ledger.append({ type: "event", value: 2 }, now);
    const saved = ledger.head();
    const uncommitted = ledger.append({ type: "event", value: 3 }, now);
    const lines = [first, second, uncommitted].map((entry) => JSON.stringify(entry));
    lines.splice(position === "before" ? 0 : 1, 0, "false");
    const corrupted = `${lines.join("\n")}\n`;
    writeFileSync(path, corrupted);

    expect(() => new FileLedger(path)).toThrow("Stored ledger entries require a record");
    expect(() => ledger.recoverUncommittedSuffix(saved)).toThrow(
      "Stored ledger entries require a record",
    );
    expect(readFileSync(path, "utf8")).toBe(corrupted);
  }));

it("refuses recovery when a JSONL record is missing its sequence and hash", () =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl", segmentMaxEntries: 1 });
    ledger.append({ type: "event", value: 1 }, now);
    ledger.append({ type: "event", value: 2 }, now);
    const saved = ledger.head();
    const archive = `${path}.seg-000001`;
    const archived = readFileSync(archive);
    appendFileSync(path, '{"record":{"type":"event"}}\n');
    const corrupted = readFileSync(path);

    expect(() => ledger.recoverUncommittedSuffix(saved)).toThrow("invalid sequence or hash");
    expect(readFileSync(path)).toEqual(corrupted);
    expect(readFileSync(archive)).toEqual(archived);
    expect(ledger.head()).toEqual(saved);
  }));

it("restores the JSONL final newline at the saved head before appending", () =>
  temp((path) => {
    const legacy = new FileLedger(path, { segmentFormat: "jsonl" });
    const first = legacy.append({ type: "event", value: 1 }, now);
    const saved = legacy.head();
    const complete = readFileSync(path, "utf8");
    writeFileSync(path, complete.slice(0, -1));

    const reopened = new FileLedger(path);
    reopened.recoverUncommittedSuffix(saved);
    expect(readFileSync(path, "utf8")).toBe(complete);
    const second = reopened.append({ type: "event", value: 2 }, now);
    expect(readLedgerSegment(path)).toEqual([first, second]);
    expect(verifyLedgerAtHead(readLedgerSegment(path), reopened.head()).ok).toBe(true);
  }));

it.each(["jsonl", "nquads"] as const)("round-trips a record type containing NUL in %s", (format) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: format });
    const record = { type: "custom\u0000event" };
    const entry = ledger.append(record, now);
    const reopened = new FileLedger(path);
    expect(reopened.entries()).toEqual([entry]);
    expect(reopened.entries()[0]?.record).toEqual(record);
    expect(verifyLedgerAtHead(reopened.entries(), ledger.head()).ok).toBe(true);
  }));

it("rejects malformed and truncated final blocks", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    ledger.append({ type: "event" }, now);
    const complete = readFileSync(path, "utf8");
    appendFileSync(path, complete.split("\n")[0] + "\n");
    expect(() => readLedgerSegment(path)).toThrow(/incomplete/i);
    expect(() => new FileLedger(path)).toThrow();
    writeFileSync(path, complete + "invalid quad\n<urn:interrupted");
    expect(() => new FileLedger(path, { allowIncompleteTail: true })).toThrow(
      /invalid N-Quads block/i,
    );
  }));

it.each([
  "jsonl",
  "nquads",
] as const)("recovers a torn %s append against the saved head", (segmentFormat) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat });
    const first = ledger.append({ type: "retained" }, now);
    const saved = ledger.head();
    const committed = readFileSync(path);
    ledger.append({ type: "torn", value: "évidence" }, now);
    const unsaved = ledger.head();
    const complete = readFileSync(path);
    const cut = complete.indexOf(Buffer.from("évidence"), committed.length) + 1;
    expect(cut).toBeGreaterThan(committed.length);
    const torn = complete.subarray(0, cut);
    writeFileSync(path, torn);

    expect(() => new FileLedger(path)).toThrow(/utf-8/i);
    expect(() => ledger.entries()).toThrow(/utf-8/i);
    expect(() => ledger.recoverUncommittedSuffix(saved)).toThrow(/utf-8/i);
    const reopened = new FileLedger(path, { allowIncompleteTail: true });
    expect(reopened.head()).toEqual(saved);
    expect(reopened.entries()).toEqual([first]);
    expect(() => reopened.entries({ allowIncompleteTail: false })).toThrow(/utf-8/i);
    expect(() => reopened.append({ type: "unsafe" }, now)).toThrow(/incomplete/i);
    expect(() => reopened.recoverUncommittedSuffix(unsaved)).toThrow(/invalid saved head/);
    expect(() => reopened.recoverUncommittedSuffix({ seq: saved.seq, hash: unsaved.hash })).toThrow(
      /invalid saved head/,
    );
    expect(readFileSync(path)).toEqual(torn);

    reopened.recoverUncommittedSuffix(saved);
    expect(readFileSync(path)).toEqual(committed);
    const second = reopened.append({ type: "recovered" }, now);
    expect(readLedgerSegment(path)).toEqual([first, second]);
    expect(verifyLedgerAtHead(reopened.entries(), reopened.head()).ok).toBe(true);

    const archive = `${path}.seg-000001`;
    writeFileSync(archive, torn);
    expect(() => reopened.entries()).toThrow(/utf-8/i);
    expect(() => reopened.recoverUncommittedSuffix(saved)).toThrow(/utf-8/i);
    expect(readFileSync(archive)).toEqual(torn);
  }));

it("recovers active N-Quads appends cut at a quad newline only against the saved prefix", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    const first = ledger.append({ type: "retained", value: "évidence" }, now);
    const saved = ledger.head();
    const committed = readFileSync(path);
    ledger.append({ type: "next", value: "a new record" }, now);
    const next = ledger.head();
    const full = readFileSync(path);
    const archive = `${path}.seg-000001`;

    const firstNewline = full.indexOf(0x0a, committed.length);
    expect(firstNewline).toBeGreaterThan(committed.length);
    expect(firstNewline).toBeLessThan(full.length - 1);
    for (let end = firstNewline; end >= 0 && end < full.length - 1; ) {
      const cut = full.subarray(0, end + 1);
      writeFileSync(path, cut);
      expect(() => new FileLedger(path)).toThrow(/incomplete/i);
      const reopened = new FileLedger(path, { allowIncompleteTail: true });
      expect(reopened.hasIncompleteTail).toBe(true);
      expect(reopened.entries()).toEqual([first]);
      expect(() => reopened.append({ type: "unsafe" }, now)).toThrow(/incomplete/i);
      expect(() => reopened.recoverUncommittedSuffix(next)).toThrow(/invalid saved head/);
      expect(readFileSync(path)).toEqual(cut);
      expect(() => readLedgerSegment(path)).toThrow(/incomplete/i);
      reopened.recoverUncommittedSuffix(saved);
      expect(readFileSync(path)).toEqual(committed);

      writeFileSync(archive, cut);
      expect(() => reopened.recoverUncommittedSuffix(saved)).toThrow(/incomplete/i);
      expect(readFileSync(archive)).toEqual(cut);
      rmSync(archive);
      end = full.indexOf(0x0a, end + 1);
    }
  }));

it("refuses an incomplete terminator, a malformed quad and a foreign graph", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    ledger.append({ type: "event" }, now);
    const complete = readFileSync(path, "utf8");
    writeFileSync(path, complete.slice(0, -1));
    expect(() => readLedgerSegment(path)).toThrow(new LedgerRowError(0, "Incomplete record block"));
    writeFileSync(path, `#\nprivate invalid quad\n${complete}`);
    expect(() => readLedgerSegment(path)).toThrow(new LedgerRowError(0, "invalid N-Quads block"));
    writeFileSync(path, "<urn:x> <urn:y> <urn:z> <urn:foreign> .\n" + complete);
    expect(() => readLedgerSegment(path)).toThrow("another graph");
  }));

it("refuses to recover a complete append with a damaged entry hash predicate", () =>
  temp((path) => {
    const ledger = new FileLedger(path, { allowIncompleteTail: true });
    ledger.append({ type: "retained" }, now);
    const saved = ledger.head();
    ledger.append({ type: "next" }, now);
    const complete = readFileSync(path, "utf8");
    const damaged = complete.replace(/#entryHash>(?=[^\n]*\n$)/, "#entryHashDamaged>");
    expect(damaged).not.toBe(complete);
    writeFileSync(path, damaged);

    expect(() => new FileLedger(path, { allowIncompleteTail: true })).toThrow(/record block/i);
    expect(() => ledger.recoverUncommittedSuffix(saved)).toThrow(/record block/i);
    expect(readFileSync(path, "utf8")).toBe(damaged);
  }));

it("recovers JSONL by filtering sequence numbers and rewriting the retained rows", () =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    const first = ledger.append({ type: "event" }, now);
    const second = ledger.append({ type: "event" }, now);
    const saved = ledger.head();
    const retained = readFileSync(path, "utf8");
    const uncommitted = ledger.append({ type: "event" }, now);
    writeFileSync(
      path,
      [first, uncommitted, second].map((entry) => ` ${JSON.stringify(entry)}\r\n`).join(""),
    );
    ledger.recoverUncommittedSuffix(saved);
    expect(readFileSync(path, "utf8")).toBe(retained);
    expect(verifyLedgerAtHead(ledger.entries(), saved).ok).toBe(true);
  }));

it("refuses JSONL recovery when an older archive contains an uncommitted row", () =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl", segmentMaxEntries: 1 });
    ledger.append({ type: "event", value: 1 }, now);
    ledger.append({ type: "event", value: 2 }, now);
    const saved = ledger.head();
    const archive = `${path}.seg-000001`;
    const uncommitted = ledger.append({ type: "event", value: 3 }, now);
    const active = readFileSync(path, "utf8");
    appendFileSync(archive, `${JSON.stringify(uncommitted)}\n`);
    const corrupted = readFileSync(archive, "utf8");

    const reopened = new FileLedger(path);
    expect(() => reopened.recoverUncommittedSuffix(saved)).toThrow(
      "uncommitted rows precede retained rows",
    );
    expect(readFileSync(archive, "utf8")).toBe(corrupted);
    expect(readFileSync(path, "utf8")).toBe(active);
    expect(reopened.head()).toEqual(ledger.head());
  }));

it("refuses N-Quads recovery when the saved entries are not a byte prefix", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    ledger.append({ type: "event" }, now);
    const firstBlock = readFileSync(path, "utf8");
    ledger.append({ type: "event" }, now);
    const saved = ledger.head();
    const retained = readFileSync(path, "utf8");
    ledger.append({ type: "event" }, now);
    const suffix = readFileSync(path, "utf8").slice(retained.length);
    const corrupted = firstBlock + suffix + retained.slice(firstBlock.length);
    writeFileSync(path, corrupted);
    expect(() => ledger.recoverUncommittedSuffix(saved)).toThrow("invalid saved head");
    expect(readFileSync(path, "utf8")).toBe(corrupted);
  }));
