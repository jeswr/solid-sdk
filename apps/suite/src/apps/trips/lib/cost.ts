// AUTHORED-BY Claude Opus 5.6
/** What a trip costs, as far as its bookings say. Currencies are never added together. */
import type { Reservation } from "@jeswr/solid-trips";
import { dateLocale } from "@/lib/dates";

export function money(price: number, currency: string, locale = dateLocale()): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    trailingZeroDisplay: "stripIfInteger",
  }).format(price);
}
/** How many decimal places a currency has: two for euros, none for yen. */
export const decimals = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits as number;

export interface TripCost {
  /** One amount for each currency, the one most bookings are in first. */
  totals: { currency: string; price: number }[];
  /** How many bookings say what they cost. */
  priced: number;
  /** How many could: a cancelled one needs no price. */
  counted: number;
}
const cancelled = ({ status }: Reservation) => /cancel/i.test(status ?? "");
export function tripCost(bookings: readonly Reservation[]): TripCost {
  const sums = new Map<string, { price: number; count: number }>();
  let priced = 0;
  let counted = 0;
  for (const item of bookings) {
    if (cancelled(item)) continue;
    counted++;
    if (item.price === undefined || !item.currency) continue;
    priced++;
    const sum = sums.get(item.currency) ?? { price: 0, count: 0 };
    sums.set(item.currency, { price: sum.price + item.price, count: sum.count + 1 });
  }
  const totals = [...sums]
    .sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b))
    // Adding 0.1 and 0.2 must not show in the total.
    .map(([currency, { price }]) => ({
      currency,
      price: Number(price.toFixed(decimals(currency))),
    }));
  return { totals, priced, counted };
}

const LOCAL: Record<string, string> = {
  AU: "AUD",
  BR: "BRL",
  CA: "CAD",
  CH: "CHF",
  CN: "CNY",
  CZ: "CZK",
  DK: "DKK",
  GB: "GBP",
  HU: "HUF",
  IN: "INR",
  JP: "JPY",
  KR: "KRW",
  MX: "MXN",
  NO: "NOK",
  NZ: "NZD",
  PL: "PLN",
  RO: "RON",
  SE: "SEK",
  SG: "SGD",
  TR: "TRY",
  US: "USD",
  ZA: "ZAR",
};
/** The currency a new booking starts with: the trip's own, or else that of the person's region. */
export function likelyCurrency(
  bookings: readonly Reservation[],
  locale = typeof navigator === "undefined" ? "" : navigator.language,
): string {
  const used = tripCost(bookings).totals[0]?.currency;
  return used ?? LOCAL[/-([A-Z]{2})\b/.exec(locale)?.[1] ?? ""] ?? "EUR";
}
export interface CurrencyChoice {
  code: string;
  label: string;
}
/** The currencies to choose from, by name: the likely ones, and then all the others. */
export function currencies(
  chosen: string,
  locale = dateLocale(),
): { likely: CurrencyChoice[]; others: CurrencyChoice[] } {
  const names = new Intl.DisplayNames(locale, { type: "currency" });
  const choice = (code: string) => {
    const name = names.of(code);
    return { code, label: name && name !== code ? `${code} (${name})` : code };
  };
  const likely = new Set([chosen, ...["EUR", ...Object.values(LOCAL)].sort()]);
  return {
    likely: [...likely].map(choice),
    others: Intl.supportedValuesOf("currency")
      .filter((code) => !likely.has(code))
      .map(choice),
  };
}
