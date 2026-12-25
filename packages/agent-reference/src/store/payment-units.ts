// AUTHORED-BY Claude Opus 5.6
/**
 * Spend totals were once kept as the amount times 100 in every currency. They are now kept in
 * the currency's own minor unit, so for a currency without two digits an old total has to be
 * converted, exactly once. The period key says which unit its amounts are in: `periodKey` ends
 * the key with {@link OWN_UNIT} wherever the two units differ, and an old key never has it.
 */
import { minorUnitDigits } from "../core/money.js";
import type { RuntimeState } from "./state.js";

const OWN_UNIT = "|minor-units";
const OLD_DIGITS = 2;

const ownUnit = (currency: string): string =>
  (minorUnitDigits(currency) ?? OLD_DIGITS) === OLD_DIGITS ? "" : OWN_UNIT;

/** The key of what a rule has spent in one currency in one calendar month. */
export function periodKey(rule: string, currency: string, at: string): string {
  return `${rule}|${currency}|${at.slice(0, 7)}${ownUnit(currency)}`;
}

interface Conversion {
  readonly period: string;
  readonly amount: (hundredths: number) => number;
}

/** How to bring an old key and its amounts up to date. Undefined when there is nothing to do. */
function conversionOf(period: string): Conversion | undefined {
  const currency = /\|([A-Z]{3})\|\d{4}-\d{2}$/.exec(period)?.[1];
  if (!currency || !ownUnit(currency)) return undefined;
  const digits = minorUnitDigits(currency) ?? OLD_DIGITS;
  return {
    period: period + OWN_UNIT,
    // Part of a unit that the currency does not have is rounded up: never to less than was spent.
    amount: (hundredths) => Math.ceil((hundredths * 10 ** digits) / 10 ** OLD_DIGITS),
  };
}

/** Convert the totals and reservations a snapshot kept in hundredths. A second call does nothing. */
export function convertSavedPaymentTotals(state: RuntimeState): void {
  const reserved: Record<string, number> = {};
  for (const [id, reservation] of Object.entries(state.paymentReservations)) {
    const conversion = conversionOf(reservation.period);
    if (!conversion) continue;
    const { period } = conversion;
    const amountMinor = conversion.amount(reservation.amountMinor);
    reserved[period] = (reserved[period] ?? 0) + amountMinor;
    state.paymentReservations[id] = { ...reservation, period, amountMinor };
  }
  const totals: Record<string, number> = {};
  for (const [key, total] of Object.entries(state.paymentTotals)) {
    const conversion = conversionOf(key);
    const period = conversion?.period ?? key;
    // Each reservation was rounded up alone, and any of them may be taken back later.
    const converted = conversion
      ? Math.max(conversion.amount(total), reserved[period] ?? 0)
      : total;
    totals[period] = (totals[period] ?? 0) + converted;
  }
  state.paymentTotals = totals;
}
