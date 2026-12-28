// AUTHORED-BY Claude Opus 5.6
/**
 * A crash during a mirrored release (sst-ans.310, .143). The mirror is the principal's copy of the
 * record, so a row it holds can never be replaced. The paid relay is in
 * outbound-content-binding.test.ts, with its fixture.
 */
import { expect, it } from "vitest";
import type { JsonObject } from "../src/core/types.js";
import { paymentFixture } from "./helpers/payment.js";
import { powerCut } from "./helpers/power-cut.js";
import { controlsFixture, owedReceipt, required } from "./helpers/runtime-controls.js";

it.each([
  ["before", 1, 0],
  ["after", 1, 0],
  ["before", 2, 1],
  ["after", 2, 1],
] as const)("sends again after a crash %s mirror write %i", async (when, write, aborted) => {
  const f = await controlsFixture();
  const disk = await powerCut(f.now);
  const open = () => {
    const { recordMirror, ...stores } = disk.open();
    return f.make({ ...stores, gates: { recordMirror } });
  };
  try {
    const crashed = await open();
    if (when === "before") disk.cutBeforeFlush(write);
    else disk.cutAfterFlushes(write);
    await f.start(crashed).catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    const runtime = await open();
    expect(runtime.undeliveredOutbound()).toEqual([]);
    expect((await f.start(runtime)).outbound).toHaveLength(1);
    expect(await runtime.auditRecord()).toMatchObject({ ok: true, outside: [] });
    const rows = disk.rows().map(({ record }) => record);
    const intended = rows.filter(({ type }) => type === "message-release-intended");
    expect(intended).toHaveLength(aborted + 1);
    expect(rows.filter(({ type }) => type === "message-release-aborted")).toEqual(
      intended
        .slice(0, aborted)
        .map(({ id }) => expect.objectContaining({ id, reason: "execution-failed" })),
    );
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("gives back an effect's payment once, then pays, after a crash before the attempt", async () => {
  const disk = await powerCut(() => new Date("2026-11-13T09:00:00.000Z"));
  let current = disk.open();
  const f = await paymentFixture(
    "pay",
    false,
    { recordMirror: { flush: () => current.recordMirror.flush() } },
    false,
    [],
    undefined,
    current,
  );
  try {
    disk.cutAfterFlushing(({ type }) => type === "payment-reserved");
    await f.pay(f.rt, "crash").catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    current = disk.open();
    f.replaceStore(current.store);
    f.replaceLedger(current.ledger);
    const runtime = await f.make();
    expect(disk.saved().paymentReservations).toEqual({});
    expect((await f.pay(runtime, "crash")).effect?.conclusion).toBe("completed");
    expect(f.effects()).toBe(1);
    expect(Object.values(disk.saved().paymentTotals)).toEqual([50_000]);
    expect(
      disk
        .rows()
        .map(({ record }) => record.type)
        .filter((type) => String(type).startsWith("payment-reserv")),
    ).toEqual(["payment-reserved", "payment-reservation-released", "payment-reserved"]);
    // CORE-R-2: the row that gives the payment back says which action it was for, and why.
    const rows = disk.rows().map(({ record }) => record as JsonObject);
    const ended = rows.findIndex(({ type }) => type === "payment-reservation-released");
    const first = rows.findIndex(({ type }) => type === "payment-reserved");
    const checked = required(
      rows
        .slice(0, first)
        .findLast(({ type, gate }) => type === "gate-check" && gate === "outbound-gate"),
    );
    const { actionDigest, check, rule, configuration } = checked;
    for (const value of [actionDigest, check, rule, configuration])
      expect(value).toEqual(expect.any(String));
    expect(rows[ended]).toMatchObject({ actionDigest, check, rule, configuration });
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("does not accept an approval again that the record says was used", async () => {
  const f = await controlsFixture();
  const disk = await powerCut(f.now);
  const open = () => {
    const { recordMirror, ...stores } = disk.open();
    return { ledger: stores.ledger, made: f.make({ ...stores, gates: { recordMirror } }) };
  };
  try {
    const { ledger, made } = open();
    const crashed = await made;
    const append = ledger.append.bind(ledger);
    // An earlier action of the same step that used an approval.
    ledger.append = (record, at, statement) => {
      if (record.type === "message-release-intended")
        append({ ...record, type: "approval-consumed", id: "urn:approval:used" }, at, statement);
      return append(record, at, statement);
    };
    disk.cutAfterFlushes(2);
    await f.start(crashed).catch(() => undefined);
    const runtime = await open().made;
    expect(required(disk.saved().usedApprovals)["urn:approval:used"]).toBe(true);
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("cancels once a notification duty of a release that a crash lost", async () => {
  const f = await controlsFixture();
  const disk = await powerCut(f.now);
  const open = () => {
    const { recordMirror, ...stores } = disk.open();
    return { ledger: stores.ledger, made: f.make({ ...stores, gates: { recordMirror } }) };
  };
  try {
    const { ledger, made } = open();
    const crashed = await made;
    const append = ledger.append.bind(ledger);
    let notice: JsonObject = {};
    // A standing rule asks for a notice of the release in the same step.
    ledger.append = (record, at, statement) => {
      if (record.type === "message-release-intended") {
        notice = { id: "urn:duty:notify", use: String((record as JsonObject).id) };
        append({ ...record, ...notice, type: "duty-created" }, at, statement);
      }
      return append(record, at, statement);
    };
    disk.cutAfterFlushes(2);
    await f.start(crashed).catch(() => undefined);
    const lost = notice;
    const runtime = await open().made;
    await f.start(runtime);
    const rows = disk.rows().map(({ record }) => record as JsonObject);
    const of = (type: string) => rows.filter((row) => row.type === type);
    const checked = required(
      of("gate-check").findLast(({ messageId }) => messageId === lost.use && lost.use),
    );
    const { messageDigest, digestBasis, check, rule, configuration } = checked;
    // CORE-R-2: each outcome says what it is about.
    const about = { messageDigest, digestBasis, check, rule, configuration };
    for (const value of [messageDigest, check, rule, configuration])
      expect(value).toEqual(expect.any(String));
    const reason = "execution-failed";
    expect(of("duty-cancelled")).toEqual([expect.objectContaining({ ...lost, ...about, reason })]);
    expect(of("message-release-aborted")).toEqual([
      expect.objectContaining({ id: lost.use, ...about, reason }),
    ]);
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("records one receipt sent and one aborted after a crash once the first was mirrored (sst-ans.143)", async () => {
  const f = await controlsFixture();
  const disk = await powerCut(f.now);
  const id = "urn:test:crash-receipt";
  const open = () => {
    const { recordMirror, ...stores } = disk.open();
    return { ...stores, gates: { recordMirror } };
  };
  try {
    const first = open();
    let reopened: ReturnType<typeof open> | undefined;
    const conversation = await owedReceipt(f, id, first, () => {
      reopened = open();
      return reopened.store;
    });
    const reconcile = async () => ({ conclusion: "not-executed" as const, reason: "fixture" });
    const effects = [{ id, execute: reconcile, reconcile }];
    const crashed = await f.make({ ...required(reopened), effects });
    disk.cutAfterFlushing(
      ({ type, kind }) => type === "message-release-intended" && kind === "receipt",
    );
    await crashed.recover().catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    const runtime = await f.make({ ...open(), effects });
    const receipts = (await runtime.recover()).outbound;
    expect(receipts).toMatchObject([{ kind: "receipt", conversation }]);
    expect((await runtime.recover()).outbound).toEqual([]);
    const rows = disk.rows().map(({ record }) => record);
    const intended = rows
      .filter(({ type, kind }) => type === "message-release-intended" && kind === "receipt")
      .map((row) => row.id);
    expect(intended).toEqual([expect.any(String), receipts[0]?.id]);
    expect(
      rows.filter(({ type }) => type === "message-release-aborted").map((row) => row.id),
    ).toEqual([intended[0]]);
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("leaves alone a release saved whole by an older engine that did not know of the crash", async () => {
  const f = await controlsFixture();
  const disk = await powerCut(f.now);
  const open = () => {
    const { recordMirror, ...stores } = disk.open();
    return { stores, made: () => f.make({ ...stores, gates: { recordMirror } }) };
  };
  try {
    const crashed = await open().made();
    disk.cutAfterFlushes(2);
    await f.start(crashed).catch(() => undefined);
    const { domain } = disk.saved();
    const runtime = await open().made();
    const sent = required((await f.start(runtime)).outbound[0]);
    runtime.close();
    // An older engine keeps the note of the crash and appends after it.
    const next = open();
    const state = next.stores.store.load();
    next.stores.store.save({ ...state, domain: { ...state.domain, ...domain } });
    const upgraded = await next.made();
    const aborted = disk
      .rows()
      .flatMap(({ record }) => (record.type === "message-release-aborted" ? [record.id] : []));
    expect(aborted).toHaveLength(1);
    expect(aborted).not.toContain(sent.id);
    expect(upgraded.undeliveredOutbound()).toMatchObject([{ id: sent.id }]);
    upgraded.close();
  } finally {
    disk.remove();
  }
});
