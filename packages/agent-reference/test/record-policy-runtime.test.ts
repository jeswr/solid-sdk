// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { factProvenance } from "../src/gates/common.js";
import { recordPeriods } from "../src/mechanisms/record-policy.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { recordEntryDataset, recordEntryFrom, recordGraphIri } from "../src/model/store/record.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { AgentRuntime, AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { EffectAdapter } from "../src/runtime/operations.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import {
  type EvidenceLedger,
  FileLedger,
  type FileLedgerOptions,
  keptPoint,
  type LedgerEntry,
  type LedgerHead,
  type LedgerRecord,
  MemoryLedger,
  verifyLedger,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const DAY = 86_400_000;
const START = "2026-11-13T09:00:00.000Z";
const RECEIPT = "awp-record-anchor+jws";
const recordPolicy = { period: "P30D" };

const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function fileLedger(bounds: FileLedgerOptions = { segmentMaxEntries: 4 }) {
  const directory = mkdtempSync(join(tmpdir(), "record-policy-runtime-"));
  directories.push(directory);
  const path = join(directory, "evidence.ledger");
  return () => new FileLedger(path, bounds);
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
      head: () => memory.head(),
      takeBack: (head) => memory.takeBack(head),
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
    const agreement = "urn:agreement:one";
    const conversation = "urn:conversation:one";
    ledger.append(
      { type: "agreement", id: agreement, conversation, termsDigest: digestOf("terms") },
      START,
    );
    const before = ledger.entries().length;
    for (const [name, condition, problem] of [
      ["urn:agreement:other", "expiry", "No such agreement"],
      [agreement, "", "Expected the condition"],
      [agreement, "  ", "Expected the condition"],
      [digestOf("terms"), "expiry", `by its id: ${agreement}`],
    ] as const)
      await expect(runtime.recordAgreementEnded(name, condition)).rejects.toThrow(problem);
    expect(ledger.entries().length).toBe(before);
    expect(runtime.agreementsHoldingRecord()).toEqual([{ agreement, formed: true }]);
    await runtime.recordAgreementEnded(agreement, "expiry");
    expect(ledger.entries().at(-1)?.record).toMatchObject({ agreement, conversation });
    expect(runtime.agreementsHoldingRecord()).toEqual([]);
  });

  it("is recorded in every conversation that formed one with the same id", async () => {
    const { runtime, ledger } = await kept();
    const agreement = "urn:agreement:one";
    const conversations = ["urn:conversation:one", "urn:conversation:two"];
    for (const conversation of [...conversations, "urn:conversation:one"])
      ledger.append({ type: "agreement", id: agreement, conversation }, START);
    await runtime.recordAgreementEnded(agreement, "expiry");
    expect(ledger.entries().slice(-2)).toMatchObject(
      conversations.map((conversation) => ({ record: { agreement, conversation } })),
    );
    expect(runtime.agreementsHoldingRecord()).toEqual([]);
  });

  it("can be recorded for one the record only refers to", async () => {
    const f = await kept(fileLedger()());
    const agreement = digestOf("terms agreed elsewhere");
    f.ledger.append({ type: "payment-receipt-recorded", agreement, order: "urn:order:1" }, START);
    f.advance(400 * DAY);
    // The payment is in the segment still being written, so more has to follow it.
    await f.start(f.runtime);
    const held = await f.runtime.removeExpiredRecord();
    expect(held.through?.seq ?? 0).toBeLessThan(
      required(f.ledger.entries().find(({ record }) => record.agreement === agreement)).seq,
    );
    expect(f.runtime.agreementsHoldingRecord()).toEqual([{ agreement, formed: false }]);
    await f.runtime.recordAgreementEnded(agreement, "The payment it covers was made.");
    expect(f.ledger.entries().at(-1)?.record).not.toHaveProperty("conversation");
    f.advance(30 * DAY);
    await f.runtime.removeExpiredRecord();
    expect(
      f.ledger.entries().some(({ record }) => record.type === "payment-receipt-recorded"),
    ).toBe(false);
    expect(verifyLedger(f.ledger.entries()).ok).toBe(true);
  });
});

describe("what the part that proposes actions asks for", () => {
  const conversation = "urn:conversation:catalogue:1";
  async function asked(record: Record<string, unknown>, policy = true) {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, ...(policy ? { recordPolicy } : {}) });
    f.onInvoke.mockImplementationOnce((ctx) => {
      ctx.record(record as never);
      return { type: "deliver", output: {}, intent: f.handler.intentForInvoke?.(ctx, {}) } as never;
    });
    await runtime.receive((await f.signed(1)) as never);
    return { ...f, ledger, runtime, core: () => ledger.entries().filter(isCore) };
  }
  const isCore = ({ record }: LedgerEntry) => record.producer === "core";

  it.each([
    "agreement",
    "agreement-ended",
    "agreement-voided",
    "agreement-transition",
    "closed-by-peer",
    "closed-locally",
    "forum-claim-closed",
    "ledger-checkpoint",
    "message-in",
    "message-out",
    "record-range-filed",
    "record-range-released",
    "witness-receipt-held",
  ])("is refused under a policy when it is a %s entry", async (type) => {
    expect((await asked({ type, conversation })).core()).toEqual([]);
    // Version 0.1 writes what it wrote before.
    const [entry] = (await asked({ type, conversation }, false)).core();
    expect(entry?.record).toEqual({ type, conversation, producer: "core" });
  });

  it("names the conversation it was asked in, not one it gave, and holds nothing", async () => {
    const f = await asked({
      type: "note",
      agreement: "urn:x",
      conversation: "urn:conversation:other",
    });
    const [entry] = f.core();
    expect(entry?.record).toMatchObject({ type: "note", conversation });
    expect(f.runtime.agreementsHoldingRecord()).toEqual([]);
    const count = f.ledger.entries().length;
    f.advance(30 * DAY);
    expect((await f.runtime.removeExpiredRecord()).entries).toBe(count - 1);
  });

  it("does not hold the record with a name that a peer put in its request", async () => {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, recordPolicy });
    f.onInvoke.mockImplementationOnce(
      (ctx) =>
        ({
          type: "deliver",
          output: {},
          intent: {
            ...f.handler.intentForInvoke?.(ctx, {}),
            parameters: { agreement: "urn:made-up" },
          },
        }) as never,
    );
    await runtime.receive((await f.signed(1)) as never);
    expect(JSON.stringify(ledger.entries())).toContain("urn:made-up");
    expect(runtime.agreementsHoldingRecord()).toEqual([]);
    const count = ledger.entries().length;
    f.advance(30 * DAY);
    expect((await runtime.removeExpiredRecord()).entries).toBe(count - 1);
  });
});

describe("a conversation the operator closes", () => {
  const conversation = "urn:conversation:catalogue:1";
  it("ends its period from then, and takes no further message", async () => {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, recordPolicy });
    await runtime.receive((await f.signed(1)) as never);
    const ends = () => {
      const periods = recordPeriods(ledger.entries(), undefined);
      const index = ledger.entries().findIndex(({ record }) => record.type === "message-in");
      return (required(periods[index]).ends - Date.parse(START)) / DAY;
    };
    f.advance(10 * DAY);
    await expect(runtime.closeConversation(conversation, " ")).rejects.toThrow("Expected");
    await expect(runtime.closeConversation("urn:conversation:none", "done")).rejects.toThrow(
      "No such conversation",
    );
    expect(ends()).toBe(30);
    await runtime.closeConversation(conversation, "The exchange is over.");
    expect(ledger.entries().at(-1)?.record).toMatchObject({
      type: "closed-locally",
      conversation,
      reason: "The exchange is over.",
    });
    expect(ends()).toBe(40);
    const again = { ...f.message(2), conversation };
    const result = await runtime.receive((await craftSigned(f.peer, again as never)) as never);
    expect(result.disposition).toBe("rejected");
    expect(ends()).toBe(40);
  });

  it("can be one that the state no longer holds, and needs a policy", async () => {
    const f = await kept();
    f.ledger.append({ type: "message-in", conversation: "urn:conversation:old" }, START);
    f.ledger.append(
      { type: "note", conversation: "urn:conversation:said", producer: "core" },
      START,
    );
    await f.runtime.closeConversation("urn:conversation:old", "over");
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({ phase: "expired" });
    await expect(f.runtime.closeConversation("urn:conversation:said", "over")).rejects.toThrow(
      "No such conversation",
    );
    const without = await (await controlsFixture()).make();
    await expect(without.closeConversation(conversation, "over")).rejects.toThrow(
      "no record policy",
    );
  });
});

describe("a message that the gate refuses", () => {
  const conversation = "urn:conversation:catalogue:1";
  const third = { name: "third", actor: "urn:agent:third", party: "urn:party:third" };
  async function twoSenders() {
    const f = await controlsFixture();
    const other = await f.cast.add(third, mandateOf("third", []), [operation.id]);
    f.cast.introduce(principal.name, third.name);
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, recordPolicy });
    await runtime.receive((await f.signed(1)) as never);
    let next = 1;
    const terms = { terms: { operation, input: {} }, termsDigest: digestOf("terms") };
    const bodies: Record<string, object> = {
      invoke: { operation, input: {}, basis: { kind: "public" } },
      describe: {},
      refuse: { ref: "urn:msg:catalogue:1", reason: "declined" },
      unsupported: { ref: "urn:msg:catalogue:1", reason: "unsupported-configuration" },
      propose: { round: 1, ...terms },
      accept: { ref: "urn:msg:catalogue:1", ...terms },
    };
    /** Ask in the first conversation, as its party or as the other agent. */
    const ask = async (from: "party" | "other", kind = "invoke") => {
      const sent = from === "party" ? sender : third;
      const message = {
        ...f.message(++next),
        kind,
        conversation,
        from: { actor: sent.actor, onBehalfOf: sent.party },
        body: required(bodies[kind]),
      };
      const wire = await craftSigned(from === "party" ? f.peer : other, message as never);
      return runtime.receive(wire as never);
    };
    const ends = () => {
      const entries = ledger.entries();
      const at = entries.findIndex(
        ({ record }) => record.type === "message-in" && record.id === "urn:msg:catalogue:1",
      );
      return (required(recordPeriods(entries, undefined)[at]).ends - Date.parse(START)) / DAY;
    };
    return { ...f, ledger, runtime, ask, ends };
  }

  it.each([
    ["party", true],
    ["other", true],
    ["party", false],
    ["other", false],
  ] as const)("extends no conversation (from: %s, closed: %s)", async (from, closed) => {
    const f = await twoSenders();
    f.advance(DAY);
    if (closed) await f.runtime.closeConversation(conversation, "The exchange is over.");
    const ends = closed ? 31 : 30;
    expect(f.ends()).toBe(ends);
    for (const kind of ["invoke", "describe", "refuse", "unsupported", "propose", "accept"]) {
      f.advance(DAY);
      const count = f.ledger.entries().length;
      expect((await f.ask(from, kind)).disposition, kind).toBe("rejected");
      expect(f.ledger.entries().length).toBeGreaterThan(count);
      expect(f.ends(), kind).toBe(ends);
    }
  });

  it.each([
    "party",
    "other",
  ] as const)("does not keep the record from shrinking (from: %s)", async (from) => {
    const f = await twoSenders();
    f.advance(DAY);
    await f.runtime.closeConversation(conversation, "The exchange is over.");
    for (let round = 1; round <= 6; round++) {
      f.advance(20 * DAY);
      expect((await f.ask(from)).reason).toBeDefined();
      await f.runtime.removeExpiredRecord();
      const oldest = Date.parse(required(f.ledger.entries()[0]).at);
      expect((f.now().getTime() - oldest) / DAY).toBeLessThanOrEqual(30);
    }
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
  });
});

describe("two years of ordinary traffic", () => {
  it("is removed at the pace it is written", async () => {
    const f = await controlsFixture();
    const adapter: EffectAdapter = {
      id: "urn:test:adapter",
      execute: async () => ({ conclusion: "completed", observed: {} }),
      reconcile: async () => ({ conclusion: "completed", observed: {} }),
    };
    const ledger = new MemoryLedger({ segmentMaxEntries: 8 });
    const runtime = await f.make({ ledger, recordPolicy, effects: [adapter] });
    const oldest: number[] = [];
    const sizes: number[] = [];
    // The kinds an agent writes now and then outside any conversation, as it writes them.
    const aside = [
      { type: "trust-pinned", kid: "k", party: sender.party },
      { type: "items-deleted", items: ["urn:item:1"] },
      { type: "reading", statement: { id: "urn:reading:1" }, digest: digestOf("reading") },
      { type: "rejection", reason: "bad-signature" },
      { type: "verification", protectedObject: digestOf("unknown"), outcome: "invalid" },
      { type: "forum-claim-closed", case: "urn:case:1", forum: "urn:forum:1" },
      { type: "email-content", id: "urn:mail:1", digest: digestOf("mail") },
    ];
    for (let days = 0; days < 720; days += 2) {
      const conversation = `urn:conversation:catalogue:${days}`;
      if (days % 4) await runtime.receive((await f.signed(days)) as never);
      else await f.start(runtime);
      if (days % 10 === 6) {
        const intent = {
          action: "use" as const,
          operation: operation.id,
          target: operation.id,
          recipient: sender.party,
          conversation,
          parameters: {},
          effectAdapter: adapter.id,
        };
        const plan = {
          adapter: adapter.id,
          key: `urn:test:effect:${days}`,
          params: {},
          intent,
          activityType: "urn:test:activity",
        };
        // biome-ignore lint/complexity/useLiteralKeys: an effect owed in a conversation, without the exchange that would owe it
        await runtime["runEffect"](conversation, plan, conversation);
        await runtime.closeConversation(conversation, "The action it was about is done.");
      }
      if (days % 50 === 20) {
        const agreement = `urn:agreement:${days}`;
        ledger.append({ type: "agreement", id: agreement, conversation }, f.now().toISOString());
        f.advance(DAY / 2);
        await runtime.recordAgreementEnded(agreement, "It was performed.");
        f.advance(-DAY / 2 + 1);
      }
      // biome-ignore lint/complexity/useLiteralKeys: written as the runtime writes them
      runtime["record"]({ ...required(aside[(days / 2) % aside.length]) });
      f.advance(2 * DAY);
      if (days % 30 !== 28) continue;
      await runtime.removeExpiredRecord();
      const [first] = ledger.entries();
      oldest.push((f.now().getTime() - Date.parse(required(first).at)) / DAY);
      sizes.push(ledger.entries().length);
    }
    expect(oldest).toHaveLength(24);
    // Nothing goes early, and nothing stays much longer than its period.
    expect(Math.max(...oldest)).toBeLessThan(36);
    // The entries written two days before the oldest one left had had their 30 days.
    expect(Math.min(...oldest)).toBeGreaterThanOrEqual(28);
    expect(sizes.at(-1)).toBeLessThan(1.5 * required(sizes[2]));
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
  }, 120_000);
});

describe("identifiers a peer chooses", () => {
  /**
   * One exchange under identifiers the peer picked, then another conversation whose last entry
   * is on day 25. Gives the period of every entry and what each day's removal takes.
   */
  async function exchange(
    chosen: { conversation?: string; id?: string },
    { closed = false, days = [] as number[] } = {},
  ) {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, recordPolicy });
    const send = async (index: number, change: Record<string, unknown>, body = {}) => {
      const message = f.message(index) as Record<string, unknown> & { body: object };
      const signed = { ...message, ...change, body: { ...message.body, ...body } };
      return runtime.receive((await craftSigned(f.peer, signed as never)) as never);
    };
    // An agreement nobody made is refused, and that closes the conversation.
    const basis = closed ? { basis: { kind: "agreement", agreement: "urn:agreement:none" } } : {};
    await send(1, chosen, basis);
    const first = ledger.entries().length;
    f.advance(DAY);
    await send(2, { conversation: Victim });
    f.advance(24 * DAY);
    // The agent's own entry: the exchange is over, so a further message would be refused.
    // biome-ignore lint/complexity/useLiteralKeys: written as the runtime writes them
    runtime["record"]({ type: "outcome", conversation: Victim });
    const periods = recordPeriods(ledger.entries(), undefined).map(({ ends, heldBy }) => [
      (ends - Date.parse(START)) / DAY,
      heldBy,
    ]);
    const types = ledger.entries().map(({ record }) => record.type);
    const removed: number[] = [];
    let now = 25;
    for (const at of days) {
      f.advance((at - now) * DAY);
      now = at;
      removed.push((await runtime.removeExpiredRecord()).entries);
    }
    return { first, periods, types, removed, total: types.length };
  }
  const Victim = "urn:conversation:victim";
  const names = {
    "the agent": principal.actor,
    "the party": principal.party,
    "the operation": operation.id,
    "the configuration": CONFIG_ED25519,
    "the peer itself": sender.actor,
    "another conversation": Victim,
    "another message": "urn:msg:catalogue:2",
  };

  it.each(
    Object.entries(names),
  )("can be that of %s without moving another entry", async (what, id) => {
    for (const closed of [false, true]) {
      const plain = await exchange({ conversation: "urn:conversation:plain" }, { closed });
      expect(new Set(plain.periods.slice(plain.first).map(([ends]) => ends))).toEqual(
        new Set([55]),
      );
      const asMessage = await exchange({ conversation: "urn:conversation:plain", id }, { closed });
      if (what !== "another message") expect(asMessage.periods).toEqual(plain.periods);
      if (what === "another conversation") continue;
      const asConversation = await exchange({ conversation: id }, { closed });
      expect(asConversation.types).toEqual(plain.types);
      expect(asConversation.periods).toEqual(plain.periods);
    }
  });

  it.each([
    false,
    true,
  ])("neither shorten nor stop removal (closed by the agent: %s)", async (closed) => {
    for (const conversation of ["urn:conversation:plain", ...Object.values(names)]) {
      if (conversation === Victim) continue;
      const { first, removed, total } = await exchange(
        { conversation },
        { closed, days: [29.9, 31.5, 54.9, 55] },
      );
      expect(removed.slice(0, 3)).toEqual([0, first, 0]);
      // The last entry is in the segment still being written, until the removals above add to it.
      expect(removed[3]).toBeGreaterThanOrEqual(total - first - 1);
    }
  });
});

describe("the agent's own effects", () => {
  const conversation = "urn:conversation:catalogue:1";
  const rows = [
    { type: "activity", activityType: "message-release", status: "started" },
    { type: "outcome", conclusion: "queued" },
    { type: "activity", activityType: "urn:test:activity", status: "intended" },
    { type: "activity", activityType: "urn:test:activity", status: "started" },
    { type: "outcome", conclusion: "uncertain" },
  ];
  const adapter: EffectAdapter = {
    id: "urn:test:adapter",
    execute: async () => ({ conclusion: "uncertain", reason: "no answer" }),
    reconcile: async () => ({ conclusion: "completed", observed: {} }),
  };

  async function acted(extra: Partial<AgentRuntimeOptions>) {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    const runtime = await f.make({ ledger, effects: [adapter], ...extra });
    await runtime.receive((await f.signed(1)) as never);
    const intent = {
      action: "use" as const,
      operation: operation.id,
      target: operation.id,
      recipient: sender.party,
      conversation,
      parameters: {},
      effectAdapter: adapter.id,
    };
    const plan = {
      adapter: adapter.id,
      key: "urn:test:effect",
      params: {},
      intent,
      activityType: "urn:test:activity",
    };
    // biome-ignore lint/complexity/useLiteralKeys: an effect owed in a conversation, without the exchange that would owe it
    await runtime["runEffect"](conversation, plan, conversation);
    const effects = () =>
      ledger
        .entries()
        .filter(({ record }) => record.type === "activity" || record.type === "outcome");
    return { ...f, runtime, ledger, effects };
  }

  it("say which conversation they belong to, and only under a policy", async () => {
    const withPolicy = await acted({ recordPolicy });
    expect(withPolicy.effects().map(({ record }) => record)).toMatchObject(
      rows.map((row) => ({ ...row, conversation })),
    );
    const without = await acted({});
    expect(without.effects().map(({ record }) => record)).toMatchObject(rows);
    for (const { record } of without.effects()) expect(record).not.toHaveProperty("conversation");
  });

  it("carry the conversation on when they conclude late", async () => {
    const f = await acted({ recordPolicy });
    f.advance(28 * DAY);
    await f.runtime.recover();
    expect(f.effects().map(({ record }) => record)).toMatchObject([
      ...rows.map((row) => ({ ...row, conversation })),
      { type: "outcome", conclusion: "completed", conversation },
    ]);
    f.advance(3 * DAY);
    await f.start(f.runtime);
    const first = required(
      f.ledger.entries().find(({ record }) => record.type === "message-in"),
    ).seq;
    expect((await f.runtime.removeExpiredRecord()).entries).toBeLessThan(first);
    f.advance(28 * DAY);
    expect((await f.runtime.removeExpiredRecord()).through?.seq).toBeGreaterThan(first);
  });
});

describe("a claim's ranges", () => {
  const range = {
    type: "record-range-filed",
    case: "urn:case:one",
    forum: "urn:forum:one",
    activity: "urn:activity:one",
    conversation: "urn:conversation:one",
    from: 0,
    through: 2,
    segment: digestOf("segment"),
    at: START,
  };
  const decision = (source: string, settled: boolean, about = range.case) => {
    const id = `urn:decision:${source}:${settled}:${about}`;
    return {
      id,
      digest: digestOf(id),
      kind: "claim" as const,
      accepted: true,
      label: "Fictional decision",
      claimType: "forum.decision",
      ...factProvenance(source, []),
      subject: sender.party,
      statement: { id, case: about, settled },
    };
  };

  const admit = (runtime: AgentRuntime, item: ReturnType<typeof decision>) =>
    // biome-ignore lint/complexity/useLiteralKeys: stands in for the admitted signed decision
    runtime["gateMemory"].facts.set(item.id, item as never);

  it.each([
    true,
    false,
  ])("are let go only by a decision of their own forum on that case (settled: %s)", async (settled) => {
    const { runtime, ledger, advance } = await kept();
    ledger.append(range, START);
    const closings = () =>
      ledger.entries().filter(({ record }) => record.type === "forum-claim-closed");
    for (const item of [
      decision("urn:forum:two", settled),
      decision(sender.actor, settled),
      decision(sender.party, settled),
      decision(range.forum, settled, "urn:case:two"),
    ]) {
      admit(runtime, item);
      await runtime.removeExpiredRecord();
      expect(closings()).toEqual([]);
    }
    advance(400 * DAY);
    expect((await runtime.removeExpiredRecord()).entries).toBe(0);
    // A forum decides a claim once, so a decision that leaves fault unsettled closes it too.
    const own = decision(range.forum, settled);
    admit(runtime, own);
    expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(0);
    expect(closings().map(({ record }) => record)).toMatchObject([{ decision: own.digest }]);
  });

  const token = (claims: object) =>
    [{ alg: "ES256" }, claims, {}]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
  const claimOf = (actor: string, through: number, hash: string = digestOf("x")) =>
    token({
      type: "ForumClaim",
      id: range.case,
      actor,
      party: sender.party,
      respondent: "urn:party:other",
      conversation: range.conversation,
      allegation: "records-differ",
      at: START,
      segment: token({
        type: "RecordSegment",
        actor,
        party: sender.party,
        conversation: range.conversation,
        terminal: { seq: through, hash, receipt: "x" },
        entries: [],
        messages: [],
      }),
    });
  const claimAbout = (ledger: EvidenceLedger, actor: string, through = 3) => {
    const { hash } = required(ledger.entries().find(({ seq }) => seq === through));
    return { forum: range.forum, request: claimOf(actor, through, hash) };
  };
  // What a handler that copies a peer's input into an action's parameters makes the gate write.
  const copied = (request: string) => [
    {
      type: "authorisation-decision",
      outcome: "permit",
      action: { recipient: range.forum, parameters: { request } },
    } as LedgerRecord,
    { type: "activity", id: range.activity },
  ];
  const forged = [token({ type: "ForumClaim", id: range.case }), claimOf(sender.actor, 1_000_000)];

  it("are never read from a request that a peer had copied into an action", async () => {
    const open = fileLedger({ segmentMaxEntries: 1 });
    const f = await kept(open());
    const ledger = open();
    const runtime = await f.make({ ledger, recordPolicy });
    for (const record of forged.flatMap(copied)) ledger.append(record, f.now().toISOString());
    await f.start(runtime);
    const count = ledger.entries().length;
    // Until the statement that first gave the policy is gone, and after it.
    for (const days of [0, 31, 31]) {
      f.advance(days * DAY);
      const last = open();
      const again = await f.make({ ledger: last, recordPolicy });
      for (const record of forged.flatMap(copied)) last.append(record, f.now().toISOString());
      await f.start(again);
      await again.removeExpiredRecord();
      expect(last.entries().some(({ record }) => record.type === "record-range-filed")).toBe(false);
    }
    expect(required(open().entries()[0]).seq).toBeGreaterThan(count);
  });

  it("have to be listed by the host when a policy is first stated over a record", async () => {
    const f = await controlsFixture();
    const ledger = new MemoryLedger();
    await f.start(await f.make({ ledger }));
    await expect(f.make({ ledger, recordPolicy })).rejects.toThrow("earlierClaims");
    // The list is the host's own, so one that can't be read or is another's is its mistake.
    for (const request of forged)
      await expect(
        f.make({ ledger, recordPolicy, earlierClaims: [{ forum: range.forum, request }] }),
      ).rejects.toThrow();
    await f.start(await f.make({ ledger, recordPolicy, earlierClaims: [] }));
    await f.make({ ledger, recordPolicy });
  });

  it("are on the record before the statement that first gives the policy", async () => {
    const f = await controlsFixture();
    const open = fileLedger();
    await f.start(await f.make({ ledger: open() }));
    const earlierClaims = [claimAbout(open(), principal.actor)];
    const filed = () =>
      open()
        .entries()
        .filter(({ record }) => record.type === "record-range-filed");
    // The power goes at the first or the second entry that the policy adds.
    for (const written of [0, 1]) {
      const ledger = open();
      const append = ledger.append.bind(ledger);
      let count = 0;
      ledger.append = (...entry) => {
        if (count++ === written) throw new Error("power lost");
        return append(...entry);
      };
      await expect(f.make({ ledger, recordPolicy, earlierClaims })).rejects.toThrow("power lost");
      expect(open().statesRecordPolicy()).toBe(false);
      await expect(f.make({ ledger: open(), recordPolicy })).rejects.toThrow("earlierClaims");
    }
    // Both entries are written, and the state that would make them stand is not.
    const save = vi.spyOn(f.store, "save").mockImplementation(() => {
      throw new Error("power lost");
    });
    const lost = await f.make({ ledger: open(), recordPolicy, earlierClaims });
    await expect(f.start(lost)).rejects.toThrow("power lost");
    save.mockRestore();
    expect(open().statesRecordPolicy()).toBe(true);
    // Recovery takes them off again, so the list is still needed, with the option or without.
    await expect(f.make({ ledger: open(), recordPolicy })).rejects.toThrow("earlierClaims");
    await expect(f.make({ ledger: open() })).rejects.toThrow("earlierClaims");
    await f.start(await f.make({ ledger: open(), recordPolicy, earlierClaims }));
    expect(filed()).toHaveLength(1);
    await f.start(await f.make({ ledger: open(), recordPolicy }));
    expect(filed()).toHaveLength(1);
    expect(verifyLedger(open().entries()).ok).toBe(true);
  });

  it("hold only in the record they are about, and leave it one that can be opened", async () => {
    for (const legacy of [false, true]) {
      const f = await controlsFixture();
      const early = new MemoryLedger();
      early.append({ type: "note", text: "from before statements" }, f.now().toISOString());
      const about = claimAbout(early, principal.actor, 1);
      const open = legacy ? () => early : fileLedger();
      if (legacy) {
        const state = f.store.load();
        state.domain._principal = { actor: principal.actor, party: principal.party };
        f.store.save(state);
      }
      const earlierClaims = [about, { forum: range.forum, request: claimOf(principal.actor, 3) }];
      for (let opened = 0; opened < 3; opened++) {
        await f.start(await f.make({ ledger: open(), recordPolicy, earlierClaims }));
        expect(verifyLedger(open().entries()).ok).toBe(true);
      }
      // The fresh record holds neither claim: both are about another one.
      expect(
        open()
          .entries()
          .filter(({ record }) => record.type === "record-range-filed"),
      ).toHaveLength(legacy ? 1 : 0);
    }
  });

  it("are entered once from the host's list, and not again when their range is gone", async () => {
    const f = await controlsFixture();
    const ledger = new MemoryLedger({ segmentMaxEntries: 1 });
    await f.start(await f.make({ ledger }));
    const earlierClaims = [claimAbout(ledger, "urn:agent:receiver")];
    const open = async () => f.make({ ledger, recordPolicy, earlierClaims });
    const filed = () =>
      ledger.entries().filter(({ record }) => record.type === "record-range-filed");
    let runtime = await open();
    await f.start(runtime);
    runtime = await open();
    await f.start(runtime);
    expect(filed()).toHaveLength(1);
    f.advance(400 * DAY);
    expect((await runtime.removeExpiredRecord()).entries).toBe(0);
    await runtime.recordClaimClosed(range.forum, range.case, "It was settled by letter.");
    f.advance(31 * DAY);
    await runtime.removeExpiredRecord();
    expect(filed()).toEqual([]);
    runtime = await open();
    await f.start(runtime);
    expect(filed()).toEqual([]);
  });

  it("can be let go on the operator's word that the claim is closed", async () => {
    const { runtime, ledger, advance } = await kept();
    const { forum, case: claim } = range;
    ledger.append(range, START);
    advance(400 * DAY);
    const refused = [
      ["urn:forum:two", claim, "refused", "No such open claim"],
      [forum, "urn:case:two", "refused", "No such open claim"],
      [forum, claim, " ", "Expected the reason"],
    ] as const;
    for (const [at, about, reason, problem] of refused)
      await expect(runtime.recordClaimClosed(at, about, reason)).rejects.toThrow(problem);
    expect((await runtime.removeExpiredRecord()).entries).toBe(0);
    await runtime.recordClaimClosed(forum, claim, "The forum refused it by letter.");
    const closed = required(ledger.entries().at(-1));
    expect(closed.record).toMatchObject({
      type: "forum-claim-closed",
      closedBecause: "The forum refused it by letter.",
    });
    expect(recordEntryFrom(recordEntryDataset(closed), recordGraphIri(closed.hash))).toEqual(
      closed,
    );
    await expect(runtime.recordClaimClosed(forum, claim, "again")).rejects.toThrow("No such open");
    expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(0);
    const without = await (await controlsFixture()).make();
    await expect(without.recordClaimClosed(forum, claim, "x")).rejects.toThrow("no record policy");
  });
});

describe("an agent opened without the option over a record that states a policy", () => {
  it("still keeps the record by that policy, and can remove what has expired", async () => {
    const open = fileLedger();
    const f = await kept(open());
    const again = open();
    const reopened = await f.make({ ledger: again });
    // It publishes the policy it keeps to, so its statement is the one already in force.
    expect(reopened.description()).toEqual(f.runtime.description());
    expect(reopened.description()).toHaveProperty("recordPolicy.period", "P30D");
    const before = again.entries().length;
    f.advance(29 * DAY);
    expect((await reopened.removeExpiredRecord()).entries).toBe(0);
    f.advance(2 * DAY);
    const { entries } = await reopened.removeExpiredRecord();
    expect(entries).toBeGreaterThan(0);
    expect(entries).toBeLessThan(before);
    expect(verifyLedger(again.entries()).ok).toBe(true);
    expect(open().entries()).toEqual(again.entries());
  });

  it("goes on after the statement that first stated it was removed", async () => {
    const open = fileLedger({ segmentMaxEntries: 4, maxSegments: 2 });
    const f = await kept(open(), { recordPolicy: { period: "P40D" } });
    await f.make({ ledger: open() });
    f.advance(41 * DAY);
    const ledger = open();
    const runtime = await f.make({ ledger });
    expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(0);
    ledger.append(
      { type: "agreement", id: "urn:agreement:one", conversation: "urn:conversation:held" },
      f.now().toISOString(),
    );
    await f.start(runtime);
    expect(ledger.entries().some(({ record }) => record.id === "urn:agreement:one")).toBe(true);
    // Reopened without the option, and far past the number of segments an agent without one keeps.
    const last = open();
    const after = await f.make({ ledger: last });
    expect(after.description()).toHaveProperty("recordPolicy.period", "P40D");
    for (let at = 0; at < 6; at += 1) await f.start(after);
    f.advance(100 * DAY);
    await after.removeExpiredRecord();
    expect(last.entries().some(({ record }) => record.id === "urn:agreement:one")).toBe(true);
    expect(open().statedRecordPolicy()?.period).toBe("P40D");
  });

  it("states a new period, and keeps the longer one for what came before", async () => {
    const open = fileLedger({ segmentMaxEntries: 1 });
    const f = await kept(open(), { recordPolicy: { period: "P60D" } });
    const early = open().entries().length;
    const shorter = await f.make({ ledger: open(), recordPolicy });
    await f.start(shorter);
    const periods = recordPeriods(open().entries(), undefined).map(
      ({ ends }) => (ends - Date.parse(START)) / DAY,
    );
    expect(periods.slice(0, early)).toEqual(Array(early).fill(60));
    expect(new Set(periods.slice(early + 1))).toEqual(new Set([30]));
    const later = await f.make({ ledger: open() });
    expect(later.description()).toHaveProperty("recordPolicy.period", "P30D");
  });

  it("does not read the record again for each exchange", async () => {
    const open = fileLedger({ segmentMaxEntries: 4, maxSegments: 2 });
    const f = await kept(open());
    const again = open();
    const reopened = await f.make({ ledger: again });
    await f.start(reopened);
    const reads = vi.spyOn(again, "entries");
    for (let i = 0; i < 5; i++) await f.start(reopened);
    expect(again.segments().length).toBeGreaterThan(2);
    const withPolicy = reads.mock.calls.length;

    const plain = fileLedger({ segmentMaxEntries: 4, maxSegments: 5_000 })();
    const other = await controlsFixture();
    const without = await other.make({ ledger: plain });
    await other.start(without);
    const plainReads = vi.spyOn(plain, "entries");
    for (let i = 0; i < 5; i++) await other.start(without);
    expect(withPolicy).toBeLessThanOrEqual(plainReads.mock.calls.length);
  });

  it("does not remove from a mirrored record", async () => {
    const f = await kept();
    const recordMirror = { flush: async () => true } as unknown as NonNullable<
      NonNullable<AgentRuntimeOptions["gates"]>["recordMirror"]
    >;
    const reopened = await f.make({ ledger: f.ledger, gates: { recordMirror } });
    f.advance(400 * DAY);
    await expect(reopened.removeExpiredRecord()).rejects.toThrow("mirrored");
    expect(f.ledger.entries()[0]?.seq).toBe(1);
  });
});
