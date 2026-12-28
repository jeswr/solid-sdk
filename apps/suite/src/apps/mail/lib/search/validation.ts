// AUTHORED-BY Codex GPT-6.1-Sol
import { SEARCH_FIELDS, type SearchField, type SearchTerm } from "./types";

export type SearchQueryErrorCode =
  | "invalid-query"
  | "unsupported-syntax"
  | "missing-value"
  | "invalid-date"
  | "invalid-ast"
  | "invalid-message";

/** A query or message built wrongly in code; nothing a person types leads here. Never echoes input. */
export class SearchQueryError extends Error {
  constructor(public readonly code: SearchQueryErrorCode) {
    super(`Mail search: ${code}`);
    this.name = "SearchQueryError";
  }
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject unsupported controls
export const forbiddenControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

/** Strict Gregorian validation, including leap centuries and years below 100. */
export function dateBoundary(value: string): number {
  const instant =
    /^\d{4}-\d{2}-\d{2}$/u.test(value) && !value.startsWith("0000")
      ? Date.parse(`${value}T00:00:00.000Z`)
      : Number.NaN;
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== value)
    throw new SearchQueryError("invalid-date");
  return instant;
}

const FLAGS: Partial<Record<SearchField, readonly string[]>> = {
  has: ["attachment"],
  is: ["unread", "read", "starred"],
};
export function makeTerm(field: string, value: string): SearchTerm {
  const known = SEARCH_FIELDS.find((name) => name === field);
  if (!known) throw new SearchQueryError("unsupported-syntax");
  if (value.trim() === "") throw new SearchQueryError("missing-value");
  if (FLAGS[known]?.includes(value) === false) throw new SearchQueryError("unsupported-syntax");
  if (known === "before" || known === "after") dateBoundary(value);
  return { type: "term", field: known, value };
}
