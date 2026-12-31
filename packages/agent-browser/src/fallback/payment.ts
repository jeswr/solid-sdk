// AUTHORED-BY Claude Opus 5.6
// The fallback browser can't prove what a payment costs, so it takes none and learns none.
import { type Operation, SCHEMA } from "@jeswr/site-model";
import { type EndpointCandidate, heuristicLabeller } from "@jeswr/site-profiler";
import { decoded } from "./known.js";

const MONEY_ACTION =
  /^(?:Buy|Order|Pay|PreOrder|Donate|Tip|Rent|Trade|MoneyTransfer|Invest)Action$/;
/** Whether the task asks for something that costs money. */
export const asksForMoney = (types: readonly string[]): boolean =>
  types.some((type) => type.startsWith(SCHEMA) && MONEY_ACTION.test(type.slice(SCHEMA.length)));

const words = (text: string) => text.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[\W_]+/g, " ");
const PAY_WORDS =
  /\b(?:buy|pay|payments?|purchase|check ?out|(?:place|complete|confirm|submit) (?:your |my |the )?order|order now|donate|donation|top ?up|bid|tip|transfer (?:money|funds))\b/i;
const PRICE = /[£$€¥₹]\s?\d|\d\s?[£€]|\b(?:GBP|USD|EUR|CHF|JPY)\b/;
const PAY_FIELD =
  /\b(?:card|cc|cvv|cvc|cvn|iban|payment|amount|total|price|sort code|account number)\b/i;

/** Whether a write may move money, by its address, its fields, its button and what is known of it. */
export async function maybePayment(write: {
  candidate: EndpointCandidate;
  names: readonly string[];
  labels: readonly string[];
  known: readonly Operation[];
}): Promise<boolean> {
  const { candidate, names, labels, known } = write;
  if (known.some((op) => op.effect === "payment")) return true;
  if ((await heuristicLabeller.label(candidate)).effect === "payment") return true;
  const url = new URL(candidate.samples.at(-1)?.url ?? candidate.urlTemplate);
  return (
    labels.some((label) => PAY_WORDS.test(words(label)) || PRICE.test(label)) ||
    PAY_WORDS.test(words(decoded(url.pathname + url.search))) ||
    names.some((name) => PAY_FIELD.test(words(name)))
  );
}
