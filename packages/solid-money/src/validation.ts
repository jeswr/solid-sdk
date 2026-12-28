// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { sanitizeText } from "@jeswr/model-runtime";
import { safeHttpIri } from "@jeswr/rdf-serialize";
import type { Money, Range, Transaction, TransactionPart } from "./types.js";
import { addAmounts, compareAmounts, parseDate } from "./values.js";

/**
 * True when `value` still has visible text after the generated writers strip
 * control characters, so validation agrees with what is actually stored.
 */
export function hasText(value: string): boolean {
  return sanitizeText(value).trim() !== "";
}

export function iri(value: string): string {
  if (safeHttpIri(value) !== value) throw new TypeError("Invalid money resource IRI");
  return value;
}
export function identifier(value: string): string {
  if (value.length > 128) throw new TypeError("Invalid money ID");
  return transactionIdentifier(value);
}
/** Generated fragments append format/index suffixes to a validated, bounded key. */
export function transactionIdentifier(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) throw new TypeError("Invalid money ID");
  return value;
}
export function instant(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value))
    throw new TypeError("Invalid money timestamp");
  parseDate(value.slice(0, 10), "YYYY-MM-DD");
  const result = Date.parse(value);
  if (!Number.isFinite(result) || Number(value.slice(11, 13)) >= 24)
    throw new TypeError("Invalid money timestamp");
  return result;
}
export function validateRange(range: Range): void {
  if (instant(range.start) > instant(range.end)) throw new TypeError("Reversed money range");
}
export function validateMoney(value: Money): void {
  if (!/^-?(0|[1-9]\d*)(?:\.\d+)?$/.test(value.amount)) throw new TypeError("Invalid money amount");
  if (!/^[A-Z]{3}$/.test(value.currency)) throw new TypeError("Explicit currency is required");
}
export function validateTransaction(value: Transaction): void {
  iri(value.id);
  iri(value.account);
  instant(value.postingTime);
  validateMoney(value);
  if (!value.description.trim()) throw new TypeError("Transaction description is required");
  for (const optional of [
    value.category,
    value.payee,
    value.derivedFrom,
    value.debitAccount,
    value.creditAccount,
  ])
    if (optional !== undefined) iri(optional);
  if (value.parts !== undefined) validateParts(value, value.parts);
}
/** Parts stand for the whole payment, so they must be exactly it, and its only categories. */
function validateParts(value: Transaction, parts: readonly TransactionPart[]): void {
  for (const part of parts) {
    validateMoney({ amount: part.amount, currency: value.currency });
    if (part.category !== undefined) iri(part.category);
  }
  const sign = compareAmounts(value.amount, "0");
  if (
    value.category !== undefined ||
    value.brokenParts !== undefined ||
    parts.length < 2 ||
    parts.some((part) => compareAmounts(part.amount, "0") !== sign || sign === 0) ||
    compareAmounts(
      parts.reduce((sum, part) => addAmounts(sum, part.amount), "0"),
      value.amount,
    ) !== 0
  )
    throw new TypeError("The parts of a transaction must add up to it");
}
/** False for a listed record that holds links the read could not show; it is read-only. */
export function isTransactionWritable(value: Transaction): boolean {
  return !value.unreadableLinks?.length;
}
