// AUTHORED-BY Claude Opus 5.6
import { normalisePhoneNumber } from "./phone";
import type { PhoneRegion } from "./plans";

export interface KeptPhone {
  /** With its country code where that is known, else the digits as they are dialled locally. */
  number: string;
  /** Digits dialled after the call is answered. A contact's number has no place for them. */
  extension?: string;
}

/** The prefix for calling abroad: "00" nearly everywhere, else the region's own. */
const ABROAD: Partial<Record<PhoneRegion, RegExp>> = {
  US: /^(?:011|00)(?=[1-9]\d{6})/,
  CA: /^(?:011|00)(?=[1-9]\d{6})/,
  AU: /^(?:0011|00)(?=[1-9]\d{6})/,
};
const EXTENSION = /(?: ?;ext=|,? ?\(?(?:extension|extn|ext|x)[.: ]*| ?[,;pw]+ ?)(\d{1,10})[#)]?$/i;
const LONGEST = 20;

/**
 * What a contact can keep of a number as people and address books write it, or undefined when it
 * isn't one that can be kept (letters, or codes with * and #).
 *
 * A number is never refused for being short, or unknown to the library's few numbering plans:
 * "999" and "87121" are real numbers. `region` is the country that numbers without a country code
 * are read in; without one, or when they can't be numbers there, their digits stay as they are.
 */
export function keepPhone(input: string, region?: PhoneRegion): KeptPhone | undefined {
  if (input.length > 256) return undefined;
  let value = input
    // Phones put invisible direction marks round the numbers people copy.
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^tel:/i, "");
  const extension = EXTENSION.exec(value)?.[1];
  if (extension) value = value.replace(EXTENSION, "").trim();
  // "(0)" is not dialled after a country code, which some put in brackets itself.
  value = value.replace(/^\((\+\d{1,3})\)/, "$1").replace(/^((?:\+|00)\d{1,3}) ?\(0\)/, "$1");
  if (!/^\+?[\d .()/-]*\d[ .()/-]*$/.test(value)) return undefined;
  let digits = value
    .replace(/[ .()/-]/g, "")
    .replace((region && ABROAD[region]) ?? /^00(?=[1-9]\d{6})/, "+");
  if (digits.length > LONGEST) return undefined;
  const known = normalisePhoneNumber(digits, region);
  if (known.ok) digits = known.number.e164;
  // The library has only some United Kingdom numbers: this covers the other areas.
  else if (region === "GB" && /^0[1-9]\d{8,9}$/.test(digits)) digits = `+44${digits.slice(1)}`;
  return extension ? { number: digits, extension } : { number: digits };
}
