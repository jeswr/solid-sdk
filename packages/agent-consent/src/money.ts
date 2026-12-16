// AUTHORED-BY Claude Opus 5.5
/**
 * Money as integer minor units with an ISO 4217 code. Amounts are never floats, so
 * a budget of $100.00 holds exactly five purchases of $20.00.
 */

export interface Money {
  /** Integer minor units (cents for USD). */
  readonly minor: number;
  /** ISO 4217 code, upper case. */
  readonly currency: string;
}

const CURRENCY = /^[A-Z]{3}$/;
/** Largest supported amount in minor units, regardless of currency. */
export const MAX_MINOR = 100_000_000;

function fractionDigits(currency: string): number {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits as number;
}

/** True when `value` is a well-formed amount (non-negative safe integer, known shape). */
export function isMoney(value: unknown): value is Money {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.minor === "number" &&
    Number.isSafeInteger(m.minor) &&
    m.minor >= 0 &&
    m.minor <= MAX_MINOR &&
    typeof m.currency === "string" &&
    CURRENCY.test(m.currency)
  );
}

/** Build an amount from major units, rejecting excess fractional digits for the currency. */
export function money(major: number | string, currency: string): Money {
  const text = typeof major === "number" ? String(major) : major.trim();
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text);
  if (!match || !CURRENCY.test(currency))
    throw new RangeError(`not an amount: ${text} ${currency}`);
  const digits = fractionDigits(currency);
  const fraction = match[2] ?? "";
  if (fraction.length > digits) throw new RangeError(`not an amount: ${text} ${currency}`);
  const minor = Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, "0"));
  const out = { minor, currency };
  if (!isMoney(out)) throw new RangeError(`not an amount: ${text} ${currency}`);
  return out;
}

const SYMBOL: Readonly<Record<string, string>> = { USD: "$", GBP: "£", EUR: "€" };

/** "$20", "$20.50", "£1,250" — whole amounts omit fractional digits. */
export function formatMoney(m: Money): string {
  const digits = fractionDigits(m.currency);
  const scale = 10 ** digits;
  const major = Math.floor(m.minor / scale);
  const fraction = m.minor % scale;
  const whole = major.toLocaleString("en-US");
  const body = fraction === 0 ? whole : `${whole}.${String(fraction).padStart(digits, "0")}`;
  const symbol = SYMBOL[m.currency];
  return symbol ? `${symbol}${body}` : `${body} ${m.currency}`;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new RangeError("currency mismatch");
  return { minor: a.minor + b.minor, currency: a.currency };
}
