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

/**
 * ISO 4217 minor units (the exponent: digits after the decimal point) for every code on
 * ISO 4217 List One that has one. Source: SIX Financial Information, the ISO 4217
 * maintenance agency, "list-one.xml" published 2026-09-17, checked 2026-12-17
 * (https://www.six-group.com/en/products-services/financial-information/data-standards.html).
 * Codes whose minor unit is "N.A." (XAG XAU XBA XBB XBC XBD XDR XPD XPT XSU XTS XUA XXX) and
 * codes not on the list are rejected rather than defaulted: a persisted `minor` amount only
 * has a meaning when its exponent is known, and the runtime's Intl data is not ISO 4217
 * (it gives HUF, IDR, COP and PKR zero digits on Node 24). Update this table, not Intl.
 */
const ISO_4217_EXPONENTS: Readonly<Record<number, string>> = {
  0: "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF",
  2: [
    "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BOV BRL BSD BTN BWP BYN BZD",
    "CAD CDF CHE CHF CHW CNY COP COU CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP",
    "GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK",
    "LBP LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO",
    "NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS",
    "SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD USN UYU UZS VED VES WST",
    "XAD XCD XCG YER ZAR ZMW ZWG",
  ].join(" "),
  3: "BHD IQD JOD KWD LYD OMR TND",
  4: "CLF UYW",
};

const EXPONENT: ReadonlyMap<string, number> = new Map(
  Object.entries(ISO_4217_EXPONENTS).flatMap(([digits, codes]) =>
    codes.split(" ").map((code) => [code, Number(digits)] as const),
  ),
);

/** Largest supported amount in minor units for a two-digit currency such as USD. */
export const MAX_MINOR = 100_000_000;
/** Largest supported amount in major units, in any currency (MAX_MINOR for two digits). */
const MAX_MAJOR = 1_000_000;

/** ISO 4217 minor-unit digits for `currency`; throws RangeError for a code without one. */
export function minorUnitDigits(currency: string): number {
  const digits = EXPONENT.get(currency);
  if (digits === undefined) throw new RangeError(`not an ISO 4217 currency: ${currency}`);
  return digits;
}

/** Largest supported amount of `currency` in its minor units. */
export function maxMinor(currency: string): number {
  return MAX_MAJOR * 10 ** minorUnitDigits(currency);
}

/** Major units (a UI's number, e.g. 19.99) to integer minor units of `currency`. */
export function toMinor(major: number, currency: string): number {
  const minor = Math.round(major * 10 ** minorUnitDigits(currency));
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > maxMinor(currency))
    throw new RangeError(`not an amount: ${major} ${currency}`);
  return minor;
}

/** Integer minor units of `currency` to major units as a number (for display and editors). */
export function toMajor(minor: number, currency: string): number {
  return minor / 10 ** minorUnitDigits(currency);
}

/**
 * Scale an amount stated in two-digit minor units (cents of a major unit) to `currency`'s
 * minor units: the profile's fixed thresholds mean the same number of major units in every
 * currency (no exchange rates). Identity for two-digit currencies.
 */
export function scaleFromCents(cents: number, currency: string): number {
  const digits = minorUnitDigits(currency);
  return digits >= 2 ? cents * 10 ** (digits - 2) : Math.round(cents / 10 ** (2 - digits));
}

/** True when `value` is a well-formed amount (non-negative safe integer, ISO 4217 code). */
export function isMoney(value: unknown): value is Money {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.minor === "number" &&
    Number.isSafeInteger(m.minor) &&
    m.minor >= 0 &&
    typeof m.currency === "string" &&
    EXPONENT.has(m.currency) &&
    m.minor <= maxMinor(m.currency)
  );
}

/** Build an amount from major units, rejecting excess fractional digits for the currency. */
export function money(major: number | string, currency: string): Money {
  const text = typeof major === "number" ? String(major) : major.trim();
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text);
  if (!match || !EXPONENT.has(currency)) throw new RangeError(`not an amount: ${text} ${currency}`);
  const digits = minorUnitDigits(currency);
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
  const digits = minorUnitDigits(m.currency);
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
