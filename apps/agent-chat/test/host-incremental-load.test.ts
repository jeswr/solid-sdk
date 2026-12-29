// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
// AUTHORED-BY Codex GPT-6.1 Sol (sst-ans.252)
import { formatMoney } from "@jeswr/agent-consent";
import {
  AgentRuntime,
  digestOf,
  type LedgerEntry,
  MemoryLedger,
  PaymentLedger,
  type RuntimeState,
  verifyLedger,
} from "@jeswr/agent-reference/host";
import { afterEach, expect, it, vi } from "vitest";
import type { EngineHost } from "../src/engine/host/host.js";
import {
  DISCARDED,
  type EngineSnapshot,
  LEDGER_SEAL_TYP,
  sign,
} from "../src/engine/host/persist.js";
import * as world from "../src/engine/host/world.js";
import { PaymentHistoryError, PROVIDER, SAM } from "../src/engine/host/world.js";
import { Session } from "../src/engine/session.js";
import { LEDGER_CHECKPOINT_INTERVAL } from "../src/engine/storage.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { START, trustStorage } from "./helpers/trust-storage.js";
import { channelWorker } from "./helpers/worker.js";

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

/** Capture the real runtime ledgers so history can be added before closing the writer. */
async function openForHistory(f: Fixture) {
  const create = vi.spyOn(AgentRuntime, "create");
  try {
    const host = await f.open();
    const ledgers = new Map(
      create.mock.calls.map(([options]) => [options.identity.party, options.ledger]),
    );
    return {
      host,
      appendHistory(party: string, rows: number) {
        const ledger = ledgers.get(party);
        if (!ledger) throw new Error(`Missing fixture ledger for ${party}`);
        for (let i = 0; i < rows; i++) ledger.append({ type: "test-history" }, START);
      },
    };
  } finally {
    create.mockRestore();
  }
}

/** Add enough history for the next user step to write a boundary. */
async function openWithHistory(f: Fixture, party: string, rows: number) {
  const { host, appendHistory } = await openForHistory(f);
  appendHistory(party, rows);
  await host.tools.explainRules();
  await host.close();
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

/** Replace only the boundary seal with one over differently hashed evidence. */
async function editBoundarySeal(f: Fixture, edit: (evidence: Record<string, unknown>) => void) {
  const snapshot = f.checkpoint();
  const checkpoint = snapshot.runtimes[SAM];
  const seq = checkpoint?.ledgerFrom;
  if (!seq) throw new Error("Missing ledger boundary");
  const boundary = structuredClone(f.rows.get(rowKey(SAM, seq)) as LedgerEntry);
  edit(boundary.record.errandEvidence as Record<string, unknown>);
  const { hash } = reseal(boundary, boundary.prev);
  expect(hash).not.toBe(boundary.hash);
  const ledgerSeal = await sign(
    snapshot.principal,
    new TextEncoder().encode(
      JSON.stringify({ type: "ErrandLedgerCheckpoint", runtime: SAM, seq, hash }),
    ),
    LEDGER_SEAL_TYP,
  );
  Object.assign(checkpoint, { ledgerSeal });
}

it("opens a checkpoint with 5,000 historical rows without reading or walking those rows", async () => {
  const f = trustStorage();
  const { host, appendHistory } = await openForHistory(f);
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  appendHistory(SAM, LEDGER_CHECKPOINT_INTERVAL);
  appendHistory(PROVIDER, 5_000);
  await host.tools.explainRules();
  await host.close();

  const sealed = [...f.rows.keys()].filter((key) => key.startsWith("engine-ledger:"));
  expect(sealed.length).toBeGreaterThan(5_000);
  const reads = f.countLedgerReads();
  const walked = f.countLedgerKeys();
  const replay = vi.spyOn(PaymentLedger.prototype, "transfer");
  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(restored.receipts()).toMatchObject([{ receipt: bought?.receipt }]);
  expect(restored.receipts()[0]?.savedHistory).toBeUndefined();
  expect(replay).not.toHaveBeenCalled();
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

it("keeps recent receipts, verifies archived approvals and pays after checkpoint restore", async () => {
  const f = trustStorage();
  const { host, appendHistory } = await openForHistory(f);
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing purchase approval");
  expect((await host.answerApproval(ask, "approve")).purchase?.status).toBe("settled");
  const [oldest] = host.receipts();
  if (!oldest?.consent) throw new Error("Missing first purchase or its signed approval");
  await host.setMandate(
    host.mandateDraft({
      kind: "monthly",
      store: "store:stride",
      limit: { minor: 20000, currency: "USD" },
    }),
  );
  for (let i = 1; i < 8; i++)
    expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const bought = host.receipts().at(-1);
  for (const [id, { ledgerThrough }] of Object.entries(f.checkpoint().runtimes))
    if ((ledgerThrough ?? 0) > 12) appendHistory(id, LEDGER_CHECKPOINT_INTERVAL);
  await host.tools.explainRules();
  await host.close();

  const replay = vi.spyOn(PaymentLedger.prototype, "transfer");
  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(
    ledgerRows(f, SAM).filter(({ record }) => record.type === "payment-receipt-recorded"),
  ).toHaveLength(8);
  expect(replay).not.toHaveBeenCalled();
  expect(restored.receipts()).toHaveLength(3);
  expect(restored.receipts().at(-1)).toMatchObject({ receipt: bought?.receipt });
  expect(restored.receipts().every(({ savedHistory }) => !savedHistory)).toBe(true);
  expect(restored.meters()).toMatchObject([{ used: { minor: 8400 } }]);
  const shopperBoundary = ledgerRows(f, SAM).findLast(
    ({ record }) => record.type === "ledger-checkpoint",
  );
  const evidence = shopperBoundary?.record.errandEvidence as Record<string, object>;
  expect(evidence.reservations).toEqual({});
  for (const field of ["receipts", "agreements", "receiptProofs"])
    expect(Object.keys(evidence[field] ?? {})).toHaveLength(3);

  const candidate = { orderRef: oldest.receipt.orderRef, receiptJws: oldest.receiptJws };
  const beforeArchive = f.countLedgerReads();
  expect(await restored.archivedReceipts([candidate])).toMatchObject([{ receipt: oldest.receipt }]);
  expect(f.countLedgerReads()).toBeGreaterThan(beforeArchive);
  expect(replay).not.toHaveBeenCalled();
  const oldRow = ledgerRows(f, SAM).find(
    ({ record }) => record.type === "payment-receipt-recorded",
  );
  if (!oldRow) throw new Error("Missing archived receipt record");
  const oldKey = rowKey(SAM, oldRow.seq);
  f.rows.delete(oldKey);
  expect(await restored.archivedReceipts([candidate])).toEqual([]);
  f.rows.set(oldKey, oldRow);

  const beforePayment = f.countLedgerReads();
  expect((await restored.tools.buyProduct("p:socks")).status).toBe("settled");
  expect(replay).toHaveBeenCalledTimes(9);
  expect(f.countLedgerReads() - beforePayment).toBe(0);
  expect(restored.meters()).toMatchObject([{ used: { minor: 9600 } }]);
  const kid = restored.deviceKid;
  await restored.close();

  if (!kid) throw new Error("Missing saved chat storage");
  await f.seedChat(kid, {
    chats: [{ id: "chat", title: "Purchases", messages: [] }],
    activeChat: "chat",
    activity: [
      {
        id: "older-order",
        at: START,
        outcome: "go",
        filter: "purchases",
        ...candidate,
        digest: oldest.consent.digest,
        consentJws: oldest.consent.jws,
        summary: "Old saved caption",
        detail: "$900.00",
      },
    ],
  });
  const session = new Session({
    ...f.options,
    openHost: (options) => WorkerHost.open(channelWorker(f.open), options),
  });
  try {
    await session.engine.ready;
    const oldOrder = () =>
      session.engine.getState().activity.find(({ id }) => id === "older-order");
    expect(oldOrder()).toMatchObject({ savedHistory: true });
    await session.engine.reviewActivity(["older-order"]);
    expect(oldOrder()?.savedHistory).toBeUndefined();
    expect(oldOrder()).toMatchObject({
      summary: `Bought ${oldest.receipt.items[0]?.name} at ${oldest.receipt.store}`,
      detail: formatMoney(oldest.receipt.total),
      consentJws: oldest.consent.jws,
    });
  } finally {
    await session.engine.close();
  }
});

it("keeps a Stop sealed into the shopper boundary and honours a later Resume", async () => {
  const f = trustStorage();
  const first = await f.open();
  await limit(first);
  const kid = first.deviceKid;
  await first.close();
  await openWithHistory(f, SAM, LEDGER_CHECKPOINT_INTERVAL - 1 - ledgerRows(f, SAM).length);
  expect(f.checkpoint().runtimes[SAM]?.ledgerFrom).toBeUndefined();
  const active = await f.open();
  await active.stop();
  await active.close();
  const stop = ledgerRows(f, SAM).find(
    ({ record }) => record.type === "principal-instruction" && record.action === "stop",
  );
  if (!stop) throw new Error("Missing Stop");
  expect(f.checkpoint().runtimes[SAM]?.ledgerFrom).toBeGreaterThan(stop.seq);

  const stoppedRows = structuredClone(f.rows);
  const stopped = await f.open();
  expect(stopped.stopped).toBe(true);
  expect(stopped.deviceKid).toBe(kid);
  await stopped.resume();
  await stopped.close();
  const running = await f.open();
  expect(running.notices).toEqual([]);
  expect(running.deviceKid).toBe(kid);
  expect(running.stopped).toBe(false);
  await running.close();

  f.rows.clear();
  for (const [key, row] of stoppedRows) f.rows.set(key, row);
  f.control().stopped = false;
  editRuntime(f, SAM, (_checkpoint, state) => {
    Object.assign(state.principalControl ?? {}, { stopped: false });
  });
  const reads = f.countLedgerReads();
  const restored = await f.open();
  expect(restored.stopped).toBe(true);
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  expect(f.countLedgerReads() - reads).toBeLessThan(100);
  await restored.close();
});

it.each([
  "standing mandate",
  "parked approval",
])("reports a damaged payment journal before reserving under a %s", async (scenario) => {
  const f = trustStorage();
  const first = await f.open();
  await first.setMandate(
    first.mandateDraft({
      kind: "monthly",
      store: "store:stride",
      limit: { minor: 5000, currency: "USD" },
    }),
  );
  expect((await first.tools.buyProduct("p:socks")).status).toBe("settled");
  await first.close();
  await openWithHistory(f, PROVIDER, 1_100);
  expect(f.checkpoint().runtimes[PROVIDER]?.ledgerFrom).toBeGreaterThan(1);
  if (scenario === "parked approval") {
    const host = await f.open();
    await limit(host);
    expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
    await host.close();
  }
  const payment = f.rows.get("engine-payment:1");
  expect(f.rows.delete("engine-payment:1")).toBe(true);

  const session = new Session(f.options);
  const warning = "The saved payment history could not be verified. No payment was made.";
  const transfers = vi.spyOn(PaymentLedger.prototype, "transfer");
  const submitted = vi.spyOn(AgentRuntime.prototype, "submitApproval");
  const refusals = () =>
    ledgerRows(f, SAM)
      .map(({ record }) => record)
      .filter(({ type }) => type === "approval-refused");
  let answer: { id: string; actionDigest: string } | undefined;
  try {
    await session.engine.ready;
    const reserved = () =>
      ledgerRows(f, SAM).filter(({ record }) => record.type === "payment-reserved");
    expect(reserved()).toHaveLength(1);
    if (scenario === "parked approval") {
      const request = session.engine.getState().pending?.request;
      if (!request) throw new Error("Missing parked approval");
      await expect(
        session.engine.respond(request.id, { kind: "approve" }, async (bytes, _kind, challenge) => {
          const { id, actionDigest } = JSON.parse(new TextDecoder().decode(bytes));
          answer = { id, actionDigest };
          return { status: "verified", challenge };
        }),
      ).rejects.toThrow(warning);
      expect(session.engine.getState().pending?.request.id).toBe(request.id);
      expect(answer?.actionDigest).toBe(request.id);
      expect.soft(refusals()).toEqual([
        expect.objectContaining({
          type: "approval-refused",
          ...answer,
          reason: "execution-failed",
        }),
      ]);
      expect(submitted).not.toHaveBeenCalled();
    } else {
      await session.choose("p:socks", "one pair, M", "Buy socks");
      expect(session.engine.getState().storageNotice).toContain(warning);
    }
    expect(reserved()).toHaveLength(1);
    expect(transfers).not.toHaveBeenCalled();
    expect(session.engine.getState().rules).toMatchObject([{ used: { minor: 1200 } }]);
  } finally {
    await session.engine.close();
  }
  if (scenario === "parked approval") {
    const restored = await f.open();
    try {
      expect
        .soft(refusals())
        .toEqual([expect.objectContaining({ ...answer, reason: "execution-failed" })]);
      const [ask] = restored.pending();
      expect(ask?.actionDigest).toBe(answer?.actionDigest);
      expect(transfers).not.toHaveBeenCalled();
      expect(
        ledgerRows(f, SAM).filter(({ record }) => record.type === "payment-reserved"),
      ).toHaveLength(1);
      // Once the history is available again, the open question can still be answered.
      f.rows.set("engine-payment:1", payment);
      if (!ask) throw new Error("Missing restored approval");
      expect((await restored.answerApproval(ask, "approve")).purchase?.status).toBe("settled");
      expect.soft(refusals()).toHaveLength(1);
    } finally {
      await restored.close();
    }
  }
});

it.each([
  "append",
  "checkpoint",
] as const)("preserves a payment-history error when the refusal %s fails", async (failure) => {
  const f = trustStorage();
  const created = vi.spyOn(world, "createWorld");
  const host = await f.open();
  try {
    await host.setMandate(host.mandateDraft());
    expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
    const [ask] = host.pending();
    if (!ask) throw new Error("Missing purchase approval");
    const jws = await host.signApproval(ask, "approve");
    const active = await created.mock.results.at(-1)?.value;
    if (!active) throw new Error("Missing active world");
    const error = new PaymentHistoryError(new Error("Unavailable payment history"));
    vi.spyOn(active, "checkPaymentLedger").mockRejectedValueOnce(error);
    const transfers = vi.spyOn(PaymentLedger.prototype, "transfer");
    const submitted = vi.spyOn(AgentRuntime.prototype, "submitApproval");
    const refused = vi.spyOn(AgentRuntime.prototype, "refuseApproval");
    const writeError = new Error("Cannot save the refusal");
    if (failure === "append") {
      const append = MemoryLedger.prototype.append;
      vi.spyOn(MemoryLedger.prototype, "append").mockImplementation(function (
        this: MemoryLedger,
        record,
        at,
      ) {
        if (record.type === "approval-refused") throw writeError;
        return append.call(this, record, at);
      });
    } else {
      vi.spyOn(f.storage, "commit").mockRejectedValueOnce(writeError);
    }
    await expect(host.answer(ask, jws)).rejects.toBe(error);
    expect(refused).toHaveBeenCalledExactlyOnceWith(jws, "execution-failed");
    expect(host.stopped).toBe(true);
    expect(submitted).not.toHaveBeenCalled();
    expect(transfers).not.toHaveBeenCalled();
    expect(ledgerRows(f, SAM).map(({ record }) => record.type)).not.toContain("payment-reserved");
  } finally {
    await host.close();
  }
});

it("does not record a payment-history failure after submission as an approval refusal", async () => {
  const f = trustStorage();
  const created = vi.spyOn(world, "createWorld");
  const host = await f.open();
  try {
    await host.setMandate(host.mandateDraft());
    expect((await host.tools.buyProduct("p:tempo")).status).toBe("trust");
    const [ask] = host.pending();
    if (ask?.kind !== "trust") throw new Error("Missing store trust question");
    const jws = await host.signApproval(ask, "approve");
    const active = await created.mock.results.at(-1)?.value;
    if (!active) throw new Error("Missing active world");
    const error = new PaymentHistoryError(new Error("Unavailable payment history"));
    const checked = vi.spyOn(active, "checkPaymentLedger").mockRejectedValueOnce(error);
    const submitted = vi.spyOn(AgentRuntime.prototype, "submitTrustDecision");
    const refused = vi.spyOn(AgentRuntime.prototype, "refuseApproval");
    const transfers = vi.spyOn(PaymentLedger.prototype, "transfer");
    await expect(host.answer(ask, jws)).rejects.toBe(error);
    expect(submitted).toHaveBeenCalledExactlyOnceWith(ask.requestId, jws);
    expect(checked).toHaveBeenCalledOnce();
    expect(refused).not.toHaveBeenCalled();
    expect(ledgerRows(f, SAM).map(({ record }) => record.type)).not.toContain("approval-refused");
    expect(transfers).not.toHaveBeenCalled();
  } finally {
    await host.close();
  }
});

function editSuffixRow(
  f: Fixture,
  type: string,
  change: (record: LedgerEntry["record"]) => LedgerEntry["record"],
) {
  const rows = ledgerRows(f, SAM);
  const from = f.checkpoint().runtimes[SAM]?.ledgerFrom ?? 0;
  const index = rows.findLastIndex(({ record, seq }) => seq > from && record.type === type);
  const first = rows[index];
  if (!first || from < 2) throw new Error(`Missing suffix row ${type}`);
  let prev = first.prev;
  for (const [offset, row] of rows.slice(index).entries()) {
    const sealed = reseal(offset === 0 ? { ...row, record: change(row.record) } : row, prev);
    f.rows.set(rowKey(SAM, row.seq), sealed);
    prev = sealed.hash;
  }
  editRuntime(f, SAM, (_checkpoint, state) => {
    state.ledgerAuditHead = { seq: rows.length, hash: prev };
  });
  expect(verifyLedger(ledgerRows(f, SAM)).ok).toBe(true);
}

it("discards a purchase suffix whose reservation and saved head were changed together", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.close();
  await openWithHistory(f, SAM, 1_100);
  const shopper = await f.open();
  expect((await shopper.tools.buyProduct("p:socks")).status).toBe("settled");
  const kid = shopper.deviceKid;
  await shopper.close();
  editSuffixRow(f, "payment-reserved", (row) => ({ ...row, amountMinor: 1, totalMinor: 1 }));
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  await restored.close();
});

it("refuses to mix genuine runtime heads from different commits", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  const older = structuredClone(f.checkpoint().runtimes[SAM]);
  if (!older?.ledgerThrough) throw new Error("Missing earlier shopper head");
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const kid = host.deviceKid;
  await host.close();

  for (const row of ledgerRows(f, SAM))
    if (row.seq > older.ledgerThrough) f.rows.delete(rowKey(SAM, row.seq));
  Object.assign(f.checkpoint().runtimes, { [SAM]: older });
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  await restored.close();
});

it("preserves a recorded mandate revocation across a genuine boundary and refuses an edited revocation suffix", async () => {
  const f = trustStorage();
  const first = await f.open();
  await limit(first);
  await first.close();
  await openWithHistory(f, SAM, 1_100);

  const create = vi.spyOn(AgentRuntime, "create");
  const host = await f.open();
  const index = create.mock.calls.findIndex(([options]) => options.identity.party === SAM);
  const runtime = await create.mock.results[index]?.value;
  create.mockRestore();
  expect(await runtime?.revokeMandate()).toMatchObject({ revoked: true });
  await host.tools.explainRules();
  const kid = host.deviceKid;
  await host.close();
  const genuine = structuredClone(f.rows);
  const revocation = ledgerRows(f, SAM).find(({ record }) => record.type === "mandate-revoked");
  if (!revocation) throw new Error("Missing mandate revocation");

  await openWithHistory(f, SAM, 1_100);
  expect(f.checkpoint().runtimes[SAM]?.ledgerFrom).toBeGreaterThan(revocation.seq);
  const compacted = await f.open();
  expect(compacted.notices).toEqual([]);
  expect(compacted.deviceKid).toBe(kid);
  expect(compacted.mandateRules()).toEqual([]);
  expect(compacted.meters()).toEqual([]);
  await compacted.close();

  f.rows.clear();
  for (const [key, value] of genuine) f.rows.set(key, value);
  editSuffixRow(f, "mandate-revoked", () => ({ type: "test-history" }));
  editRuntime(f, SAM, (_checkpoint, state) => {
    state.revokedMandates = [];
  });
  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  await restored.close();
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
])("rejects a boundary seal for rehashed %s with the signed tip intact", async (_name, edit) => {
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

  await editBoundarySeal(f, edit);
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
