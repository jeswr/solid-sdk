// AUTHORED-BY Claude Opus 5.6
/**
 * ISO 4217 minor units: the digits after the decimal point for each code on List One that has
 * one. The same table as `@jeswr/agent-consent` (src/money.ts), which this package does not
 * depend on; a test compares the two. A code that is not listed has no known minor unit, so
 * callers refuse the amount.
 */
const MINOR_UNIT_DIGITS: Readonly<Record<number, string>> = {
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

const DIGITS: ReadonlyMap<string, number> = new Map(
  Object.entries(MINOR_UNIT_DIGITS).flatMap(([digits, codes]) =>
    codes.split(" ").map((code) => [code, Number(digits)] as const),
  ),
);

/** The minor-unit digits of a currency, or undefined when ISO 4217 lists none. */
export function minorUnitDigits(currency: unknown): number | undefined {
  return typeof currency === "string" ? DIGITS.get(currency) : undefined;
}

/**
 * A non-negative amount in whole minor units of its currency. Undefined when the currency is
 * unknown, the amount is out of range, or it has more digits than the currency has.
 */
export function minorUnits(amount: unknown, currency: unknown): number | undefined {
  const digits = minorUnitDigits(currency);
  const major = typeof amount === "string" && amount.trim() ? Number(amount) : amount;
  if (digits === undefined || typeof major !== "number" || !(major >= 0)) return undefined;
  const scaled = major * 10 ** digits;
  const minor = Math.round(scaled);
  return Number.isSafeInteger(minor) && Math.abs(scaled - minor) < 1e-7 ? minor : undefined;
}

/** Whole minor units back to an amount in the currency. */
export function majorUnits(minor: number, currency: string): number {
  return minor / 10 ** (minorUnitDigits(currency) ?? 0);
}
