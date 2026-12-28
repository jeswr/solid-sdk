// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { convertSavedPaymentTotals, periodKey } from "../src/store/payment-units.js";
import { emptyState, MemoryStateStore, type RuntimeState } from "../src/store/state.js";
import { controlsFixture } from "./helpers/runtime-controls.js";

const at = "2026-11-13T09:00:00.000Z";
const rule = "urn:rule:spend";
/** The key and the unit as they were written before: the amount times 100, whatever the currency. */
const old = (currency: string, of = rule) => `${of}|${currency}|2026-11`;
function saved(payments: [currency: string, amounts: number[]][]): RuntimeState {
  const state = emptyState();
  for (const [currency, amounts] of payments) {
    const period = old(currency);
    state.paymentTotals[period] = amounts.reduce(
      (sum, amount) => sum + Math.round(amount * 100),
      0,
    );
    amounts.forEach((amount, i) => {
      state.paymentReservations[`urn:release:${currency}:${i}`] = {
        digest: `sha-256:${i}`,
        period,
        amountMinor: Math.round(amount * 100),
      };
    });
  }
  return state;
}

it("reads totals saved in hundredths in the currency's own minor unit, once", () => {
  const state = saved([
    ["KWD", [5, 1.25]],
    ["JPY", [700]],
    ["CLF", [2]],
    ["GBP", [12.34]],
  ]);
  convertSavedPaymentTotals(state);
  const converted = {
    [periodKey(rule, "KWD", at)]: 6250,
    [periodKey(rule, "JPY", at)]: 700,
    [periodKey(rule, "CLF", at)]: 20_000,
    [periodKey(rule, "GBP", at)]: 1234,
  };
  expect(state.paymentTotals).toEqual(converted);
  expect(Object.keys(state.paymentTotals)).toEqual(Object.keys(converted));
  expect(Object.values(state.paymentReservations).map((r) => [r.period, r.amountMinor])).toEqual([
    [periodKey(rule, "KWD", at), 5000],
    [periodKey(rule, "KWD", at), 1250],
    [periodKey(rule, "JPY", at), 700],
    [periodKey(rule, "CLF", at), 20_000],
    [periodKey(rule, "GBP", at), 1234],
  ]);
  const once = structuredClone(state);
  convertSavedPaymentTotals(state);
  expect(state).toEqual(once);
});

it("marks the unit in the key only where the two units differ", () => {
  expect(periodKey(rule, "GBP", at)).toBe(old("GBP"));
  expect(periodKey(rule, "KWD", at)).not.toBe(old("KWD"));
  expect(periodKey(rule, "JPY", at)).not.toBe(old("JPY"));
});

it("never rounds an old part of a unit down, and never takes back more than the total", () => {
  // Half a yen was accepted before, although the currency has no such unit.
  const state = saved([["JPY", [500.5, 500.5]]]);
  convertSavedPaymentTotals(state);
  const amounts = Object.values(state.paymentReservations).map((r) => r.amountMinor);
  expect(amounts).toEqual([501, 501]);
  expect(state.paymentTotals).toEqual({ [periodKey(rule, "JPY", at)]: 1002 });
});

it("keeps a rule whose name holds the separator, and a key it does not know", () => {
  const state = emptyState();
  state.paymentTotals = { [old("KWD", "urn:a|GBP|2026-11")]: 500, other: 7, [old("XXX")]: 9 };
  convertSavedPaymentTotals(state);
  expect(state.paymentTotals).toEqual({
    [periodKey("urn:a|GBP|2026-11", "KWD", at)]: 5000,
    other: 7,
    [old("XXX")]: 9,
  });
});

it("keeps prior spend when a rounded reservation is taken back", () => {
  const state = saved([["JPY", [0.5, 0.5]]]);
  // Earlier spend of 10 yen no longer has an individual reservation.
  state.paymentTotals[old("JPY")] = 1100;
  convertSavedPaymentTotals(state);
  const reserved = Object.values(state.paymentReservations).reduce(
    (sum, r) => sum + r.amountMinor,
    0,
  );
  expect(state.paymentTotals[periodKey(rule, "JPY", at)]).toBe(10 + reserved);
});

it("fails closed if a saved total cannot cover its reservations or cannot be converted exactly", () => {
  for (const total of [undefined, -1, 0, 99, 100.5, Number.MAX_SAFE_INTEGER]) {
    const state = saved([["KWD", [1]]]);
    if (total === undefined) delete state.paymentTotals[old("KWD")];
    else state.paymentTotals[old("KWD")] = total;
    const before = structuredClone(state);
    expect(() => convertSavedPaymentTotals(state)).toThrow(/payment/i);
    expect(state).toEqual(before);
  }
});

it("adds an old total to one already kept in the new unit", () => {
  const state = emptyState();
  state.paymentTotals = { [periodKey(rule, "KWD", at)]: 1000, [old("KWD")]: 500 };
  convertSavedPaymentTotals(state);
  expect(state.paymentTotals).toEqual({ [periodKey(rule, "KWD", at)]: 6000 });
});

it("does not debit the previous month if a reservation cannot fit in the new month", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const state = runtime["state"];
  const previous = old("GBP");
  const next = "2026-12-01T00:00:00.000Z";
  state.paymentTotals[previous] = 200;
  state.paymentTotals[periodKey(rule, "GBP", next)] = Number.MAX_SAFE_INTEGER;
  state.paymentReservations["urn:r"] = {
    period: previous,
    amountMinor: 100,
    digest: "sha-256:payment",
  };
  const before = structuredClone(state.paymentTotals);
  const head = f.ledger.entries().length;
  const payment = { key: "urn:r", intent: { parameters: { currency: "GBP" } } };
  expect(() => runtime["movePaymentReservation"](payment as never, rule, next)).toThrow(
    /payment total/i,
  );
  expect(state.paymentTotals).toEqual(before);
  expect(state.paymentReservations["urn:r"]?.period).toBe(previous);
  expect(f.ledger.entries()).toHaveLength(head);
});

// 5 KWD paid before the upgrade was read as 0.5 KWD, so 9.5 KWD more passed a limit of 10 (R3).
it("a runtime that loads an old snapshot counts what was already spent", async () => {
  const f = await controlsFixture();
  await f.make();
  const snapshot = f.store.load();
  Object.assign(snapshot, {
    paymentTotals: saved([["KWD", [5]]]).paymentTotals,
    paymentReservations: saved([["KWD", [5]]]).paymentReservations,
  });
  const intent = {
    action: "pay",
    target: "urn:op:pay",
    parameters: { amount: 6, currency: "KWD" },
  };
  const limit = { perAction: 10, perPeriod: 10, period: "calendar-month", currency: "KWD" };
  const exceeds = async (store: MemoryStateStore, amount: number) => {
    const runtime = await f.make({ store });
    return runtime["outbound"]["paymentExceedsLimit"](
      { ...intent, parameters: { ...intent.parameters, amount } } as never,
      rule,
      limit as never,
      at,
    );
  };
  const store = MemoryStateStore.from(snapshot);
  expect(await exceeds(store, 6)).toBe(true);
  expect(await exceeds(store, 5)).toBe(false);
  // The same after the runtime has saved its state and started again.
  const runtime = await f.make({ store });
  await runtime.checkpoint();
  expect(store.load().paymentTotals).toEqual({ [periodKey(rule, "KWD", at)]: 5000 });
  expect(await exceeds(MemoryStateStore.from(store.load()), 6)).toBe(true);
  expect(await exceeds(MemoryStateStore.from(store.load()), 5)).toBe(false);
});
