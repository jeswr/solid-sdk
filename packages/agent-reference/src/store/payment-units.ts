// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
    amount: (hundredths) =>
      digits < OLD_DIGITS
        ? Math.ceil(hundredths / 10 ** (OLD_DIGITS - digits))
        : hundredths * 10 ** (digits - OLD_DIGITS),
  };
}

export function checkedPaymentTotal(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error("Invalid payment total or reservation");
  return amount;
}

/** Convert the totals and reservations a snapshot kept in hundredths. A second call does nothing. */
export function convertSavedPaymentTotals(state: RuntimeState): void {
  const remaining = new Map(Object.entries(state.paymentTotals));
  const reservations = { ...state.paymentReservations };
  const totals: Record<string, number> = {};
  for (const [id, reservation] of Object.entries(state.paymentReservations)) {
    const held = checkedPaymentTotal(reservation.amountMinor);
    const balance = remaining.get(reservation.period);
    if (balance === undefined) throw new Error("Missing payment total for reservation");
    remaining.set(reservation.period, checkedPaymentTotal(checkedPaymentTotal(balance) - held));
    const conversion = conversionOf(reservation.period);
    const period = conversion?.period ?? reservation.period;
    const amountMinor = conversion?.amount(held) ?? held;
    totals[period] = checkedPaymentTotal((totals[period] ?? 0) + amountMinor);
    if (conversion) reservations[id] = { ...reservation, period, amountMinor };
  }
  // Round the rest separately. Releasing a rounded-up reservation must never refund prior spend.
  for (const [key, total] of remaining) {
    const conversion = conversionOf(key);
    const period = conversion?.period ?? key;
    const converted = conversion?.amount(checkedPaymentTotal(total)) ?? checkedPaymentTotal(total);
    totals[period] = checkedPaymentTotal((totals[period] ?? 0) + converted);
  }
  state.paymentReservations = reservations;
  state.paymentTotals = totals;
}
