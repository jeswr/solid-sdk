// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { PurposeBoundStore } from "../src/domains/purpose-store.js";
import {
  FileLedger,
  LEDGER_GENESIS,
  LedgerRowError,
  legacyApprovalRedaction,
  MemoryLedger,
  readLedgerSegment,
  verifyLedger,
  verifyLedgerAtHead,
  verifyLedgerRange,
} from "../src/store/ledger.js";

const at = "2026-11-20T09:00:00Z";
const temp = (run: (path: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-strict-"));
  try {
    run(join(dir, "ledger.jsonl"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

it.each([
  [
    "extra field",
    (row: string) => row.replace(/^\{/, '{"private-field":"private-value",'),
    "unsealed top-level field",
  ],
  ["negative zero", (row: string) => row.replace('"measure":0', '"measure":-0'), "negative zero"],
  [
    "duplicate hiding overflow",
    (row: string) => row.replace('"measure":0', '"measure":1e400,"measure":0'),
    "duplicate JSON member",
  ],
  [
    "nested escaped duplicate",
    (row: string) => row.replace('"measure":0', '"meas\\u0075re":1,"measure":0'),
    "duplicate JSON member",
  ],
  [
    "duplicate sealed field with identical value",
    (row: string) => row.replace('"seq":2', '"seq":2,"seq":2'),
    "duplicate JSON member",
  ],
  [
    "duplicate before numeric validation",
    (row: string) => row.replace('"measure":0', '"overflow":1e400,"measure":0,"measure":0'),
    "duplicate JSON member",
  ],
  [
    "malformed JSON",
    (row: string) => row.replace('"measure":0', '"measure":private-value'),
    "invalid JSON syntax",
  ],
])("refuses a hand-edited JSONL row with %s", (_label, alter, rule) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: "jsonl" });
    const earlier = ledger.append({ type: "earlier" }, at);
    ledger.append({ type: "event", nested: [{ measure: 0 }] }, at);
    const saved = ledger.head();
    const [first, second = ""] = readFileSync(path, "utf8").split("\n");
    const corrupted = `${first}\n${alter(second)}\n`;
    writeFileSync(path, corrupted);

    for (const read of [
      () => new FileLedger(path),
      () => verifyLedgerAtHead(ledger.entries(), saved),
      () => ledger.recoverUncommittedSuffix(saved),
      () => ledger.recoverUncommittedSuffix(earlier),
    ]) {
      expect(read).toThrow(
        expect.objectContaining({
          constructor: LedgerRowError,
          rowIndex: 1,
          rule,
          message: `Corrupt ledger row 1: ${rule}`,
        }),
      );
      expect(readFileSync(path, "utf8")).toBe(corrupted);
    }
  }));

it("refuses unsealed fields on decoded rows at a trusted head", () => {
  const ledger = new MemoryLedger();
  const sealed = ledger.append({ type: "event" }, at);
  const extra = { ...sealed, privateField: "private-value" };
  expect(verifyLedgerAtHead([extra], ledger.head())).toMatchObject({
    ok: false,
    firstBadSeq: 1,
    firstBadIndex: 0,
    problem: "unsealed top-level field",
  });
});

it("refuses negative zero in a decoded payload at a trusted head", () => {
  const ledger = new MemoryLedger();
  const sealed = ledger.append({ type: "event", measure: [0] }, at);
  const altered = { ...sealed, record: { ...sealed.record, measure: [-0] } };
  expect(() => verifyLedgerAtHead([altered], ledger.head())).toThrow(
    new LedgerRowError(0, "negative zero"),
  );
});

it("refuses negative zero in an N-Quads payload on read", () =>
  temp((path) => {
    const ledger = new FileLedger(path);
    ledger.append({ type: "event", measure: 0 }, at);
    const original = readFileSync(path, "utf8");
    const altered = original.replace(
      '<https://schema.org/value> "0"^^<http://www.w3.org/2001/XMLSchema#integer>',
      '<https://schema.org/value> "-0"^^<http://www.w3.org/2001/XMLSchema#decimal>',
    );
    expect(altered).not.toBe(original);
    writeFileSync(path, altered);
    expect(() => readLedgerSegment(path)).toThrow(new LedgerRowError(0, "negative zero"));
  }));

it.each(["jsonl", "nquads"] as const)("writes negative zero as ordinary zero in %s", (format) =>
  temp((path) => {
    const ledger = new FileLedger(path, { segmentFormat: format });
    const entry = ledger.append({ type: "event", measure: [-0] }, at);
    expect(entry.record.measure).toEqual([0]);
    expect(readLedgerSegment(path)).toEqual([entry]);
  }));

it.each([
  "jsonl",
  "nquads",
] as const)("refuses an altered purpose-store revision in %s before checking which evidence to repair", (format) =>
  temp((path) => {
    const item = {
      id: "urn:example:item",
      claimType: "example",
      source: "urn:example:source",
      data: {},
      grant: {
        id: "urn:example:grant",
        target: "urn:example:item",
        policy: { id: "urn:example:policy" },
        assignee: "urn:example:organisation",
        validUntil: at,
      },
      storedAt: at,
      revision: "urn:example:committed-revision",
    };
    const snapshot = `${path}.snapshot`;
    writeFileSync(snapshot, JSON.stringify({ version: 1, items: [item] }));
    const earlierRevision = "urn:example:earlier-revision";
    const ledger = new FileLedger(path, { segmentFormat: format });
    ledger.append({ type: "data-stored", item: item.id, revision: earlierRevision }, at);
    const original = readFileSync(path, "utf8");
    const altered = original.replace(earlierRevision, item.revision);
    const open = () =>
      new PurposeBoundStore("urn:example:organisation", [], () => new Date(at), undefined, {
        path: snapshot,
        ledgerPath: path,
      });

    writeFileSync(path, altered);
    expect(open).toThrow(
      expect.objectContaining({
        constructor: LedgerRowError,
        rowIndex: 0,
        rule: "hash mismatch",
        message: "Corrupt ledger row 0: hash mismatch",
      }),
    );
    expect(readFileSync(path, "utf8")).toBe(altered);

    writeFileSync(path, original);
    expect(
      open()
        .auditEntries()
        .map(({ record }) => record),
    ).toMatchObject([
      { type: "data-stored", revision: earlierRevision },
      { type: "data-stored", revision: item.revision, recovered: true },
    ]);
    expect(open().auditEntries()).toHaveLength(2);
  }));

it("opens and verifies a clean 10,000-row JSONL ledger", () =>
  temp((path) => {
    const ledger = new MemoryLedger();
    for (let i = 0; i < 10_000; i++) {
      ledger.append(
        {
          type: "event",
          nested: [{ measure: i, text: 'fictional { "value": 2 } \\' }, { measure: i + 1 }],
        },
        at,
      );
    }
    writeFileSync(
      path,
      ledger
        .entries()
        .map((entry) => `${JSON.stringify(entry)}\n`)
        .join(""),
    );
    const timings = Array.from({ length: 7 }, () => {
      const start = performance.now();
      const rows = readLedgerSegment(path);
      const check = verifyLedgerAtHead(rows, ledger.head());
      const elapsed = performance.now() - start;
      expect(check.ok).toBe(true);
      expect(rows).toHaveLength(10_000);
      return elapsed;
    });
    const median = timings.sort((a, b) => a - b)[3];
    if (median === undefined) throw new Error("Missing ledger read timings");
    console.info(`10,000 JSONL rows, read + verify median: ${median.toFixed(1)} ms`);
  }));

it("refuses a statement on a legacy row even if its original seal still matches", () => {
  const ledger = new MemoryLedger();
  const row = ledger.append({ type: "event" }, at);
  expect(verifyLedger([row]).ok).toBe(true);
  expect(verifyLedger([{ ...row, statement: "sha-256:" + "a".repeat(64) }]).ok).toBe(false);
});

it("checks the header even on a legacy approval with a matching witness commitment", () => {
  const ledger = new MemoryLedger();
  const approval = ledger.append({ type: "approval", jws: "fictional-private-approval" }, at);
  const redacted = legacyApprovalRedaction(approval);
  if (!redacted) throw new Error("Expected a redacted approval");
  const malformed = { ...redacted, statement: "sha-256:" + "a".repeat(64) };
  expect(
    verifyLedgerRange([redacted], LEDGER_GENESIS, ledger.head(), new Set([digestOf(redacted)])).ok,
  ).toBe(true);
  expect(
    verifyLedgerRange([malformed], LEDGER_GENESIS, ledger.head(), new Set([digestOf(malformed)]))
      .ok,
  ).toBe(false);
});

it("reports the bad row of a range instead of throwing", () => {
  const ledger = new MemoryLedger();
  ledger.append({ type: "event", measure: 1 }, at);
  const sealed = ledger.append({ type: "event", measure: 0, list: [{ a: 1 }] }, at);
  const range = (row: object) =>
    verifyLedgerRange([ledger.entries()[0]!, row as typeof sealed], LEDGER_GENESIS, sealed);
  expect(range(sealed)).toMatchObject({ ok: true });
  expect(range({ ...sealed, record: { ...sealed.record, measure: -0 } })).toMatchObject({
    ok: false,
    firstBadSeq: 2,
    problem: "negative zero",
  });
  expect(range({ ...sealed, privateField: "private-value" })).toMatchObject({
    ok: false,
    firstBadSeq: 2,
  });
  const polluted = JSON.parse(JSON.stringify(sealed).replace("{", '{"__proto__":{"x":1},'));
  expect(range(polluted)).toMatchObject({ ok: false, firstBadSeq: 2 });
});

it.each([
  ["a top-level __proto__", (line: string) => line.replace("{", '{"__proto__":{"x":1},')],
  ["a duplicate inside an array", (line: string) => line.replace('{"a":1}', '{"a":2,"a":1}')],
])("refuses %s in a JSONL row on read", (_label, corrupt) =>
  temp((path) => {
    const ledger = new MemoryLedger();
    ledger.append({ type: "event", list: [{ a: 1 }] }, at);
    const line = JSON.stringify(ledger.entries()[0]);
    writeFileSync(path, `${line}\n`);
    expect(readLedgerSegment(path)).toHaveLength(1);
    const corrupted = corrupt(line);
    expect(corrupted).not.toBe(line);
    writeFileSync(path, `${corrupted}\n`);
    expect(() => {
      const [row] = readLedgerSegment(path);
      if (!verifyLedgerRange([row!], LEDGER_GENESIS, row!).ok) throw new Error("refused");
    }).toThrow();
  }));
