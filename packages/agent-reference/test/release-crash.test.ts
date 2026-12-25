// AUTHORED-BY Claude Opus 5.6
/**
 * A crash during a mirrored release (sst-ans.310, .143). The mirror is the principal's copy of the
 * record, so a row it holds can never be replaced. The paid relay is in
 * outbound-content-binding.test.ts, with its fixture.
 */
import { expect, it } from "vitest";
import { paymentFixture } from "./helpers/payment.js";
import { powerCut } from "./helpers/power-cut.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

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
    disk.cutAfterFlushing("payment-reserved");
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
