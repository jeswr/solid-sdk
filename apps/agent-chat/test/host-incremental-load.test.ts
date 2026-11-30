// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
import {
  AgentRuntime,
  digestOf,
  type LedgerEntry,
  type RuntimeState,
  verifyLedger,
} from "@jeswr/agent-reference/host";
import { afterEach, expect, it, vi } from "vitest";
import type { EngineHost } from "../src/engine/host/host.js";
import { DISCARDED, type EngineSnapshot } from "../src/engine/host/persist.js";
import { PROVIDER, SAM } from "../src/engine/host/world.js";
import { START, trustStorage } from "./helpers/trust-storage.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Fixture = ReturnType<typeof trustStorage>;

const rowKey = (runtime: string, seq: number) => `engine-ledger:${JSON.stringify([runtime, seq])}`;

async function limit(host: EngineHost) {
  await host.setMandate(
    host.mandateDraft({
      kind: "monthly",
      store: "store:stride",
      limit: { minor: 2000, currency: "USD" },
    }),
  );
}

/** Open once while a runtime gains enough history for the next checkpoint to write a boundary. */
async function openWithHistory(f: Fixture, party: string, rows: number) {
  const create = AgentRuntime.create.bind(AgentRuntime);
  const spy = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
    const runtime = await create(options);
    if (options.identity.party === party)
      for (let i = 0; i < rows; i++) options.ledger?.append({ type: "test-history" }, START);
    return runtime;
  });
  const host = await f.open();
  await host.close();
  spy.mockRestore();
}

function ledgerRows(f: Fixture, runtime: string): LedgerEntry[] {
  const rows: LedgerEntry[] = [];
  for (let seq = 1; f.rows.has(rowKey(runtime, seq)); seq++)
    rows.push(f.rows.get(rowKey(runtime, seq)) as LedgerEntry);
  return rows;
}

/** Seal a row exactly as the reference ledger does, with unkeyed hashes only. */
function reseal(entry: LedgerEntry, prev: string): LedgerEntry {
  const { seq, at, record, sealVersion, statement } = entry;
  const header = { seq, at, prev, ...(sealVersion === 2 ? { sealVersion, statement } : {}) };
  if (entry.recordDigest === undefined)
    return { ...header, record, hash: digestOf({ ...header, record }) };
  const recordDigest = digestOf(record);
  return { ...header, record, recordDigest, hash: digestOf({ ...header, recordDigest }) };
}

function editRuntime(
  f: Fixture,
  runtime: string,
  edit: (checkpoint: Record<string, unknown>, state: RuntimeState) => void,
) {
  const checkpoint = f.checkpoint().runtimes[runtime] as unknown as Record<string, unknown>;
  const state = JSON.parse(String(checkpoint.state)) as RuntimeState;
  edit(checkpoint, state);
  checkpoint.state = JSON.stringify(state);
}

/**
 * Replace the shopper's last row with a consistently hashed boundary whose evidence says
 * nothing was spent or revoked, and point the saved checkpoint at it (review PoC).
 */
function forgeBoundary(f: Fixture) {
  const rows = ledgerRows(f, SAM);
  const n = rows.length;
  const previous = rows[n - 2];
  const last = rows[n - 1];
  if (!previous || !last) throw new Error("Missing shopper ledger");
  const findLast = (match: (record: LedgerEntry["record"]) => boolean) =>
    rows.findLast(({ record }) => match(record));
  const grant = findLast((record) => record.type === "grant" && record.kind === "owner-mandate");
  const verification = findLast(
    (record) =>
      record.type === "verification" &&
      record.outcome === "valid" &&
      record.protectedObject !== undefined,
  );
  const implementation = findLast((record) => record.type === "implementation-statement");
  const boundary = reseal(
    {
      ...last,
      record: {
        type: "ledger-checkpoint",
        lastPrunedSeq: n - 1,
        lastPrunedHash: previous.hash,
        ...(implementation ? { implementation } : {}),
        errandEvidence: {
          totals: {},
          revocations: [],
          grant,
          verification,
        },
      },
    },
    previous.hash,
  );
  f.rows.set(rowKey(SAM, n), boundary);
  editRuntime(f, SAM, (checkpoint, state) => {
    state.ledgerAuditHead = { seq: n, hash: boundary.hash };
    state.paymentTotals = {};
    state.revokedMandates = [];
    checkpoint.ledgerFrom = n;
    checkpoint.ledgerThrough = n;
  });
  for (const [id, runtime] of Object.entries(f.checkpoint().runtimes))
    if (id !== SAM) Object.assign(runtime, { ledgerThrough: ledgerRows(f, id).length });
}

/** Edit the saved boundary's record, then rehash it and every later row so the chain verifies. */
function editBoundary(f: Fixture, edit: (evidence: Record<string, unknown>) => void) {
  const checkpoint = f.checkpoint().runtimes[SAM];
  const from = checkpoint?.ledgerFrom;
  const through = checkpoint?.ledgerThrough;
  if (!from || !through) throw new Error("Missing ledger boundary");
  let prev = (f.rows.get(rowKey(SAM, from)) as LedgerEntry).prev;
  for (let seq = from; seq <= through; seq++) {
    const row = structuredClone(f.rows.get(rowKey(SAM, seq)) as LedgerEntry);
    if (seq === from) edit(row.record.errandEvidence as Record<string, unknown>);
    const sealed = reseal(row, prev);
    f.rows.set(rowKey(SAM, seq), sealed);
    prev = sealed.hash;
  }
  editRuntime(f, SAM, (_checkpoint, state) => {
    state.ledgerAuditHead = { seq: through, hash: prev };
    state.paymentTotals = {};
  });
}

it("opens a checkpoint with 5,000 historical rows without reading or walking those rows", async () => {
  const f = trustStorage();
  await openWithHistory(f, PROVIDER, 5_000);
  const sealed = [...f.rows.keys()].filter((key) => key.startsWith("engine-ledger:"));
  expect(sealed.length).toBeGreaterThan(5_000);

  const reads = f.countLedgerReads();
  const walked = f.countLedgerKeys();
  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(f.countLedgerReads() - reads).toBeLessThan(100);
  expect(f.countLedgerKeys() - walked).toBeLessThan(100);
  for (const key of sealed) expect(f.rows.has(key)).toBe(true);
  await restored.close();

  // An explicit history read can still verify the complete chain.
  const history = (await f.storage.load()).snapshot as EngineSnapshot;
  const entries = history.runtimes[PROVIDER]?.entries ?? [];
  expect(entries.length).toBeGreaterThan(5_000);
  expect(verifyLedger(entries).ok).toBe(true);

  const boundary = f.checkpoint().runtimes[PROVIDER]?.ledgerFrom;
  const boundaryRow = f.rows.get(rowKey(PROVIDER, boundary ?? 0));
  if (!boundary || !boundaryRow) throw new Error("Missing ledger boundary");
  Object.assign(boundaryRow, { prev: "changed" });
  const damaged = await f.open();
  expect(damaged.notices).toContain(DISCARDED);
  await damaged.close();
});

it("refuses a resealed boundary that resets the shopper's spend", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const kid = host.deviceKid;
  await host.close();

  forgeBoundary(f);
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  expect(restored.meters()).toEqual([]);
  expect(restored.hasMandate).toBe(false);
  await restored.close();
});

it("refuses a resealed boundary that drops a recorded revocation", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  await host.changeSpending({ kind: "off", store: "store:stride" });
  const kid = host.deviceKid;
  await host.close();

  forgeBoundary(f);
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  expect(restored.mandateRules()).toEqual([]);
  await restored.close();
});

it.each([
  [
    "spend totals",
    (evidence: Record<string, unknown>) => {
      evidence.totals = {};
    },
  ],
  [
    "recorded receipt terms",
    (evidence: Record<string, unknown>) => {
      const agreements = evidence.agreements as Record<string, { service: string }>;
      for (const terms of Object.values(agreements)) terms.service = "Gold watch";
    },
  ],
])("refuses a signed boundary whose %s were edited and rehashed", async (_name, edit) => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  await host.close();
  await openWithHistory(f, SAM, 1_100);
  expect(f.checkpoint().runtimes[SAM]?.ledgerFrom).toBeGreaterThan(1);

  const genuine = await f.open();
  expect(genuine.notices).toEqual([]);
  expect(genuine.meters()).toMatchObject([{ used: { minor: 1200 } }]);
  const kid = genuine.deviceKid;
  await genuine.close();

  editBoundary(f, edit);
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  expect(restored.meters()).toEqual([]);
  await restored.close();
});

it("keeps receipts verified after their ledger rows fall behind the boundary", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  await host.close();
  await openWithHistory(f, SAM, 1_100);
  const from = f.checkpoint().runtimes[SAM]?.ledgerFrom ?? 0;
  const recorded = ledgerRows(f, SAM).findIndex(
    ({ record }) => record.type === "payment-receipt-recorded",
  );
  expect(recorded + 1).toBeLessThan(from);

  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(restored.receipts()).toMatchObject([
    { receipt: bought?.receipt, receiptJws: bought?.receiptJws },
  ]);
  expect(restored.receipts()[0]?.savedHistory).toBeUndefined();
  expect(restored.meters()).toMatchObject([{ used: { minor: 1200 }, remaining: { minor: 800 } }]);
  expect((await restored.tools.buyProduct("p:socks")).status).toBe("approval");
  await restored.close();
});
