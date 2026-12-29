// AUTHORED-BY Claude Opus 5.6
/** CORE-OUT-9a: an action that waits for the record is evaluated again, or it stops. */
import { expect, it, vi } from "vitest";
import type { JsonObject } from "../src/core/types.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { readExpectedOutline } from "../src/engine/outline.js";
import { checkOutline } from "../src/formal/check.js";
import { loadSemantics } from "../src/formal/load.js";
import type { GateContext } from "../src/gates/common.js";
import { packageText } from "../src/platform/index.js";
import { outlineOf, recordWait } from "../src/trace/types.js";
import { paymentFixture } from "./helpers/payment.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

type Mirror = NonNullable<GateContext["recordMirror"]>;

async function fixture(mirror: Mirror, options: { messageLifetimeMs?: number } = {}) {
  const f = await controlsFixture();
  const runtime = await f.make({
    gates: { sink: f.trace.sink("receiver"), recordMirror: mirror },
    ...options,
  });
  const records = () => f.ledger.entries().map(({ record }) => record as unknown as JsonObject);
  const gate = (kind: "check" | "decision") =>
    f.trace.events().filter((event) => event.part === "outbound-gate" && event.kind === kind);
  return { ...f, runtime, records, gate };
}

it.each([1, 2])("evaluates a message again after a wait at write %s", async (failing) => {
  let writes = 0;
  const recover = vi.fn(async () => {});
  const f = await fixture({ flush: async () => ++writes !== failing, recover, maxWaitMs: 60_000 });
  const result = await f.start(f.runtime);
  expect(result).toMatchObject({ disposition: "local", outbound: [{ kind: "invoke" }] });
  expect(recover).toHaveBeenCalledOnce();
  const decisions = f.gate("decision");
  expect(decisions.map(({ outcome }) => outcome)).toEqual(["go"]);
  const [wait, ...more] = f.trace.events().filter(recordWait);
  expect(more).toEqual([]);
  const suspendedRun = required(required(wait).gateRun);
  const { gateRun } = required(decisions[0]);
  const checks = (run: number | undefined) =>
    f.gate("check").filter((event) => event.gateRun === run);
  // The first evaluation has verdicts and no decision. The second gives every verdict again.
  expect(checks(suspendedRun).length).toBeGreaterThan(0);
  expect(new Set(checks(gateRun).map(({ check }) => check))).toEqual(
    new Set([...checks(suspendedRun).map(({ check }) => check), "evidence"]),
  );
  expect(f.gate("check").map(({ verdict }) => verdict)).not.toContain("indeterminate");
  expect(f.records().filter(({ type }) => type === "record-wait")).toMatchObject([
    { gateRun, suspendedRun, failedAttempts: 1, waitedMs: expect.any(Number) },
  ]);
  expect(gateRunProblems(f.trace.events())).toEqual([]);
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, judged: 1, unjudged: 0 });
});

it.each([
  ["the bound the host gives", { maxWaitMs: 20 }, {}],
  ["the time of the message", { maxWaitMs: 60_000 }, { messageLifetimeMs: 20 }],
] as const)("stops when the record is not back within %s", async (_, bound, options) => {
  const recover = vi.fn(() => new Promise<void>(() => {}));
  const f = await fixture({ flush: async () => false, recover, ...bound }, options);
  expect(await f.start(f.runtime)).toMatchObject({ reason: "record-unavailable", outbound: [] });
  expect(recover).toHaveBeenCalledOnce();
  expect(f.gate("check").at(-1)).toMatchObject({
    check: "evidence",
    verdict: "indeterminate",
    reason: "record-unavailable",
  });
  expect(f.gate("decision")).toMatchObject([{ outcome: "stop", reason: "record-unavailable" }]);
  expect(f.runtime.undeliveredOutbound()).toEqual([]);
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

it.each([
  ["does not wait without a bound", {}, 0],
  ["waits once, and stops when a write fails again", { maxWaitMs: 60_000 }, 1],
] as const)("%s", async (_, bound, waits) => {
  let back = false;
  const recover = vi.fn(async () => {
    back = true;
  });
  // The store takes the write after the wait and loses the next one.
  const flush = async () => {
    const taken = back;
    back = false;
    return taken;
  };
  const f = await fixture({ flush, recover, ...bound });
  expect(await f.start(f.runtime)).toMatchObject({ reason: "record-unavailable", outbound: [] });
  expect(recover).toHaveBeenCalledTimes(waits);
  expect(f.gate("decision")).toMatchObject([{ outcome: "stop", reason: "record-unavailable" }]);
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

it("evaluates an effect again after a wait, and pays once", async () => {
  const pay = async (loses: boolean) => {
    let lost = !loses;
    const rows = () => f.ledger.entries().map(({ record }) => record as unknown as JsonObject);
    const recover = vi.fn(async () => {});
    const f = await paymentFixture("pay", false, {
      recordMirror: {
        flush: async () => {
          if (lost || !rows().some(({ type }) => type === "payment-reserved")) return true;
          lost = true;
          return false;
        },
        recover,
        maxWaitMs: 60_000,
      },
    });
    expect((await f.pay(f.rt, "waited")).effect?.conclusion).toBe("completed");
    expect(f.effects()).toBe(1);
    expect(recover).toHaveBeenCalledTimes(loses ? 1 : 0);
    expect(gateRunProblems(f.recorder.events())).toEqual([]);
    const types = rows().map(({ type }) => type);
    const count = (type: string) => types.filter((each) => each === type).length;
    return {
      reserved: count("payment-reserved"),
      released: count("payment-reservation-released"),
      waits: count("record-wait"),
      outcomes: f.recorder
        .events()
        .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision")
        .map(({ outcome }) => outcome),
    };
  };
  const plain = await pay(false);
  expect(plain).toMatchObject({ reserved: 1, released: 0, waits: 0 });
  expect(await pay(true)).toEqual({ ...plain, reserved: 2, released: 1, waits: 1 });
});

it.each([
  ["go", (row: JsonObject) => row.type === "gate-decision" && row.outcome === "go"],
  ["last check", (row: JsonObject) => row.check === "evidence" && row.verdict === "pass"],
] as const)("gives a payment back when its %s is not written", async (_, lost) => {
  const f = await paymentFixture("pay", false);
  const append = f.ledger.append.bind(f.ledger);
  let armed = false;
  f.ledger.append = (record, ...rest) => {
    const row = record as unknown as JsonObject;
    armed ||= row.type === "payment-reserved";
    if (armed && lost(row)) throw new Error("Fictional append failure");
    return append(record, ...rest);
  };
  const failed = await f.pay(f.rt, "lost").catch(() => undefined);
  expect(armed).toBe(true);
  expect(failed?.effect?.conclusion).not.toBe("completed");
  expect(f.effects()).toBe(0);
  const { paymentTotals, paymentReservations, paymentReleases, paymentOrders } = f.rt["state"];
  expect(Object.values(paymentTotals).reduce((sum, total) => sum + total, 0)).toBe(0);
  expect([paymentReservations, paymentReleases, paymentOrders]).toEqual([{}, {}, {}]);
  expect(f.ledger.entries().map(({ record }) => record.type)).toContain(
    "payment-reservation-released",
  );
  expect(
    f.recorder
      .events()
      .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision")
      .at(-1),
  ).toMatchObject({ outcome: "stop", reason: "record-unavailable" });
});

it("leaves the wait in the trace and out of the outline (CF-7)", async () => {
  const run = async (failing?: number) => {
    let writes = 0;
    const f = await fixture({
      flush: async () => ++writes !== failing,
      recover: async () => {},
      maxWaitMs: 60_000,
    });
    await f.start(f.runtime);
    return f.trace.events();
  };
  const problems = (events: Awaited<ReturnType<typeof run>>) =>
    checkOutline(events, loadSemantics(packageText)).map(({ index: _, ...problem }) => problem);
  // The fixture has no data terms, so a release that never waits has that one problem too.
  const plain = problems(await run());
  expect(plain).toMatchObject([{ kind: "missing-check", detail: "data-terms" }]);
  const waited = await run(2);
  expect(waited.filter(recordWait)).toHaveLength(1);
  expect(problems(waited)).toEqual(plain);
  // Without the wait in the trace, the first evaluation looks like a run without a decision.
  const unmarked = waited.filter((event) => !recordWait(event));
  expect(problems(unmarked)).not.toEqual(plain);
  const outline = outlineOf({ events: waited });
  expect(outline).toEqual(outlineOf({ events: unmarked }));
  const read = (entries: object[]) =>
    readExpectedOutline("some-case", "main", "baseline", () => JSON.stringify(entries));
  expect(read(outline)).toEqual(outline);
  // An expected outline holds five kinds of event, and the wait is none of them.
  const wait = { agent: "a", part: "record", kind: "record", reason: "record-unavailable" };
  expect(() => read([...outline, wait])).toThrow();
});
