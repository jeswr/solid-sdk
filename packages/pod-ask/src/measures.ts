// AUTHORED-BY Claude Opus 5.6
/** The number that an answer states, for a question that compares it with another one. */
import type { PodAnswer } from "./items.js";

export interface Measure {
  readonly amount: number;
  /** ISO code, for money. */
  readonly currency?: string;
  /** Worked out from everything that was asked about, not read from the closest payment or text. */
  readonly exact: boolean;
}
const measures = new WeakMap<PodAnswer, Measure>();
export const measureOf = (answer: PodAnswer): Measure | undefined => measures.get(answer);
export function measured(answer: PodAnswer, measure: Measure | undefined): PodAnswer {
  if (measure) measures.set(answer, measure);
  return answer;
}
/** The one amount of money in a text: "£408.00", "408 GBP". */
export function amountIn(text: string): { amount: number; currency: string } | undefined {
  const found = [
    ...text.matchAll(
      /([£$€])\s?(\d[\d,]*(?:\.\d+)?)|\b(\d[\d,]*(?:\.\d+)?)\s?(GBP|EUR|USD|pounds|euros|dollars|quid)\b/giu,
    ),
  ];
  const [one] = found;
  if (!one || found.length > 1) return undefined;
  const [, sign, before, after, unit] = one;
  return {
    amount: Number((before ?? (after as string)).replaceAll(",", "")),
    currency: CURRENCIES[(sign ?? (unit as string)).toLowerCase()] as string,
  };
}
const CURRENCIES: Record<string, string> = {
  "£": "GBP",
  gbp: "GBP",
  pounds: "GBP",
  quid: "GBP",
  "€": "EUR",
  eur: "EUR",
  euros: "EUR",
  // biome-ignore lint/style/useNamingConvention: the sign as it is typed
  $: "USD",
  usd: "USD",
  dollars: "USD",
};
