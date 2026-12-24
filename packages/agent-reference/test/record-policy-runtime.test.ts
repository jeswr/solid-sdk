// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signStatement } from "../src/mechanisms/statements.js";
import type { AgentRuntime, AgentRuntimeOptions } from "../src/runtime/agent.js";
import {
  type EvidenceLedger,
  FileLedger,
  keptPoint,
  type LedgerHead,
  MemoryLedger,
  verifyLedger,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { controlsFixture, principal, required, sender } from "./helpers/runtime-controls.js";

const DAY = 86_400_000;
const RECEIPT = "awp-record-anchor+jws";
const recordPolicy = { period: "P30D" };

const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function fileLedger() {
  const directory = mkdtempSync(join(tmpdir(), "record-policy-runtime-"));
  directories.push(directory);
  const path = join(directory, "evidence.ledger");
  return () => new FileLedger(path, { segmentMaxEntries: 4 });
}

async function kept(
  ledger: EvidenceLedger = new MemoryLedger({ segmentMaxEntries: 4 }),
  extra: Partial<AgentRuntimeOptions> = {},
) {
  const f = await controlsFixture();
  const runtime = await f.make({ ledger, recordPolicy, ...extra });
  await f.start(runtime);
  return { ...f, runtime, ledger };
}

describe("the description", () => {
  it("publishes the policy only when the agent opts in", async () => {
    const f = await controlsFixture();
    const without = await f.make({ ledger: new MemoryLedger() });
    const opted = await f.make({
      ledger: new MemoryLedger(),
      store: new MemoryStateStore(),
      recordPolicy,
    });

    expect(without.description()).not.toHaveProperty("recordPolicy");
    const { recordPolicy: published, ...rest } = opted.description() as unknown as Record<
      string,
      unknown
    >;
    expect(rest).toEqual(without.description());
    expect(published).toEqual({
      readers: [
        { reader: "principal", entries: "every-entry" },
        { reader: "operator", entries: "every-entry", purpose: "run-and-repair" },
        { reader: "other-party", entries: "witnessed-range" },
        { reader: "forum", entries: "filed-claim" },
      ],
      period: "P30D",
      timeForClaims: { given: false },
      afterDeletion: "entry-unchanged",
      endOfPeriod: "oldest-segments-removed",
    });
  });

  it("is signed with the policy, and its digest is sealed into every entry", async () => {
    const { runtime, ledger } = await kept(undefined, {
      recordPolicy: { period: "P45D", timeForClaims: "P90D" },
    });
    const [activation] = ledger.entries();
    const statement = decodeCompactPayload(String(activation?.record.jws));
    expect(statement.description).toMatchObject({
      recordPolicy: { period: "P45D", timeForClaims: { given: true, duration: "P90D" } },
    });
    for (const entry of ledger.entries())
      expect(entry.statement).toBe(runtime.implementationStatementDigest);
  });

  it.each([
    "P29D",
    "P0D",
    "PT720H",
    "P1M",
    "P-30D",
    "30",
    "",
  ])("refuses to open an agent that states a period of %j", async (period) => {
    const f = await controlsFixture();
    await expect(f.make({ recordPolicy: { period } })).rejects.toThrow("Invalid record policy");
    expect(f.ledger.entries()).toEqual([]);
  });

  it("refuses to open over a ledger that can't be kept by the policy", async () => {
    const f = await controlsFixture();
    const memory = new MemoryLedger();
    const ledger: EvidenceLedger = {
      append: (...entry) => memory.append(...entry),
      entries: () => memory.entries(),
    };
    await expect(f.make({ ledger, recordPolicy })).rejects.toThrow("record policy");
  });

  it("refuses to open with a mirrored record, whose copy has another period", async () => {
    const f = await controlsFixture();
    const recordMirror = { flush: async () => true } as unknown as NonNullable<
      NonNullable<AgentRuntimeOptions["gates"]>["recordMirror"]
    >;
    await expect(f.make({ recordPolicy, gates: { recordMirror } })).rejects.toThrow("mirrored");
  });
});

describe("removal at the end of the period", () => {
  it("needs a policy", async () => {
    const f = await controlsFixture();
    const runtime = await f.make();
    await expect(runtime.removeExpiredRecord()).rejects.toThrow("no record policy");
    await expect(runtime.recordAgreementEnded("urn:agreement", "expiry")).rejects.toThrow(
      "no record policy",
    );
    await expect(runtime.holdWitnessReceipt("a.b.c")).rejects.toThrow("no record policy");
  });

  it("removes nothing while the oldest period runs", async () => {
    const { runtime, ledger, advance } = await kept();
    const before = structuredClone(ledger.entries());
    advance(30 * DAY - 1);
    expect(await runtime.removeExpiredRecord()).toEqual({ segments: 0, entries: 0 });
    expect(ledger.entries()).toEqual(before);
  });

  it("removes whole segments, and the agent goes on from the kept point", async () => {
    const f = await kept();
    const { runtime, ledger, advance } = f;
    const before = structuredClone(ledger.entries());
    advance(30 * DAY);
    const report = await runtime.removeExpiredRecord();
    expect(report.entries).toBeGreaterThan(0);
    expect(report.entries % 4).toBe(0);
    expect(report.entries).toBeLessThan(before.length);
    const through = required(report.through);
    expect(through.hash).toBe(before[report.entries - 1]?.hash);
    expect(ledger.entries().slice(0, before.length - report.entries)).toEqual(
      before.slice(report.entries),
    );
    expect(verifyLedger(ledger.entries())).toMatchObject({ ok: true });
    expect(keptPoint(ledger.entries())).toMatchObject({
      point: through,
      statement: runtime.implementationStatementDigest,
      activation: before[0],
    });

    // The next exchange, and a restart from the saved state, continue the same chain.
    await f.start(runtime);
    const reopened = await f.make({ ledger, recordPolicy });
    await f.start(reopened);
    expect(verifyLedger(ledger.entries())).toMatchObject({ ok: true });
  });

  it("does not remove by itself, however old the entries are", async () => {
    const f = await kept();
    const count = f.ledger.entries().length;
    f.advance(400 * DAY);
    await f.start(f.runtime);
    expect(f.ledger.entries().length).toBeGreaterThan(count);
    expect(keptPoint(f.ledger.entries())).toBeUndefined();
  });

  it("never prunes a file ledger by count", async () => {
    const open = fileLedger();
    const f = await kept(open());
    for (let i = 0; i < 40; i++) await f.start(f.runtime);
    const entries = open().entries();
    expect(entries.length).toBeGreaterThan(4 * 64);
    expect(entries[0]?.seq).toBe(1);
  }, 60_000);

  it("finishes a removal that stopped after the kept point was saved", async () => {
    const open = fileLedger();
    const ledger = open();
    const f = await kept(ledger);
    const before = ledger.entries().length;
    f.advance(31 * DAY);
    const prepare = ledger.prepareRemoval.bind(ledger);
    vi.spyOn(ledger, "prepareRemoval").mockImplementation((at, statement) => {
      const removal = prepare(at, statement);
      return (
        removal && {
          ...removal,
          remove: () => {
            throw new Error("power lost");
          },
        }
      );
    });
    await expect(f.runtime.removeExpiredRecord()).rejects.toThrow("power lost");

    const again = open();
    expect(again.entries()[0]?.seq).toBe(1);
    expect(again.entries().length).toBeGreaterThan(before);
    expect(verifyLedger(again.entries())).toMatchObject({ ok: true });
    const reopened = await f.make({ ledger: again, recordPolicy });
    expect((await reopened.removeExpiredRecord()).entries).toBeGreaterThan(0);
    expect(verifyLedger(again.entries())).toMatchObject({ ok: true });
  });

  it("removes nothing when saving the kept point fails", async () => {
    const f = await kept();
    f.advance(31 * DAY);
    const first = f.ledger.entries()[0];
    vi.spyOn(f.store, "save").mockImplementation(() => {
      throw new Error("disk full");
    });
    await expect(f.runtime.removeExpiredRecord()).rejects.toThrow("disk full");
    expect(f.ledger.entries()[0]).toEqual(first);
  });
});

describe("a held witness receipt", () => {
  type Fixture = Awaited<ReturnType<typeof kept>>;
  const body = (f: Fixture, point: LedgerHead, extra: Record<string, unknown> = {}) => ({
    type: "RecordAnchorReceipt",
    actor: sender.actor,
    party: sender.party,
    subject: principal.actor,
    subjectParty: principal.party,
    ...point,
    at: f.now().toISOString(),
    ...extra,
  });
  const pointAt = ({ ledger }: Fixture, seq: number): LedgerHead => {
    const { hash } = required(ledger.entries().find((entry) => entry.seq === seq));
    return { seq, hash };
  };

  it("goes into the kept point, and the rest is exported and verified from there", async () => {
    const f = await kept();
    const runtime: AgentRuntime = f.runtime;
    // From here each entry commits to its record, so that a range can withhold it.
    const { seq } = runtime.recordHead();
    await f.start(runtime);
    const anchor = pointAt(f, Math.floor(f.ledger.entries().length / 4) * 4);
    expect(anchor.seq).toBeGreaterThanOrEqual(seq);
    const receipt = await signStatement(
      f.peer.actorKey,
      RECEIPT,
      body(f, anchor, { statement: runtime.recordStatementAt(anchor) }),
    );
    await runtime.holdWitnessReceipt(receipt);
    f.advance(31 * DAY);
    const report = await runtime.removeExpiredRecord();
    expect(report.through).toEqual(anchor);
    const held = required(keptPoint(f.ledger.entries()));
    expect(held.witnessReceipts).toEqual([receipt]);

    const terminal = runtime.recordHead();
    const { jws } = await runtime.exportRecord(
      "urn:conversation:none",
      { ...held.point, receipt },
      { ...terminal, receipt: "e30.e30.e30" },
    );
    const segment = decodeCompactPayload(jws) as unknown as {
      entries: { entry: Parameters<typeof verifyLedgerRange>[0][number] }[];
    };
    const range = segment.entries.map(({ entry }) => entry);
    const verified = verifyLedgerRange(range, held.point, terminal, undefined, held.statement);
    expect(verified).toMatchObject({ ok: true });
    const other = `sha-256:${"0".repeat(64)}`;
    expect(verifyLedgerRange(range, held.point, terminal, undefined, other).ok).toBe(false);
    expect(
      verifyLedgerRange(range, { ...held.point, hash: other }, terminal, undefined, held.statement)
        .ok,
    ).toBe(false);
  });

  it("is refused unless another party signed it for a point of this record", async () => {
    const f = await kept();
    const point = pointAt(f, 4);
    const signed = (extra: Record<string, unknown>, key = f.peer.actorKey, at = point) =>
      signStatement(key, RECEIPT, body(f, at, extra));
    const own = { actor: principal.actor, party: principal.party };
    const wrongHash = { seq: 4, hash: pointAt(f, 3).hash };
    const refused = {
      forged: await signed({}, f.receiver.actorKey),
      "signed by the subject itself": await signed(own, f.receiver.actorKey),
      "for another agent": await signed({ subject: "urn:agent:other" }),
      "for another party": await signed({ subjectParty: "urn:party:other" }),
      "for another chain": await signed({}, f.peer.actorKey, wrongHash),
      "for a later point": await signed({}, f.peer.actorKey, { seq: 9999, hash: point.hash }),
      "from another chain": await signed({
        interval: { conversation: "urn:conversation:a", from: wrongHash },
      }),
      unsigned: `${(await signed({})).split(".").slice(0, 2).join(".")}.`,
    };
    const before = f.ledger.entries().length;
    for (const [name, receipt] of Object.entries(refused))
      await expect(f.runtime.holdWitnessReceipt(receipt), name).rejects.toThrow();
    expect(f.ledger.entries().length).toBe(before);
    await f.runtime.holdWitnessReceipt(await signed({}));
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({
      type: "witness-receipt-held",
      witness: sender.actor,
      seq: 4,
    });
  });
});

describe("the end of an agreement", () => {
  it("is recorded only for an agreement in the record, with its condition", async () => {
    const { runtime, ledger } = await kept();
    const before = ledger.entries().length;
    await expect(runtime.recordAgreementEnded("urn:agreement:other", "expiry")).rejects.toThrow(
      "No such agreement",
    );
    expect(ledger.entries().length).toBe(before);
  });
});
