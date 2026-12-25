// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { SearchClause, SearchQuery, SearchTerm } from "./types";
import { forbiddenControl, makeTerm, SearchQueryError } from "./validation";

/** Copies go to someone too, so `cc:` looks at everyone a message went to. */
const OPERATORS: Readonly<Record<string, string>> = {
  from: "from",
  to: "to",
  cc: "to",
  subject: "subject",
  has: "has",
  is: "is",
  in: "in",
  label: "label",
  before: "before",
  after: "after",
};
/** Fields that hold any text. The others take a value of their own, or are just words. */
const FREE = ["from", "to", "subject"];

const quotedText = (source: string) => source.replace(/\\(["\\])/g, "$1");
const day = (value: string) =>
  value.replace(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/,
    (_all, year: string, month: string, date: string) =>
      `${year}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`,
  );

/**
 * Reads what a person typed. Words, quoted phrases and the operators are looked for together;
 * `OR` starts an alternative, and `-` or `NOT` leaves something out. Nothing is refused: what
 * can't be an operator is a word, without the brackets and commas around it.
 */
export function parseQuery(query: string): SearchQuery {
  if (typeof query !== "string") throw new SearchQueryError("invalid-query");
  // Phones type curly quotation marks.
  const typed = query.includes('"') ? query : query.replace(/[“”„]/g, '"');
  const source = typed.replace(new RegExp(forbiddenControl, "gu"), " ");
  let rest = source.trimStart();
  let terms: SearchClause[] = [];
  let negated = false;
  const clauses: { type: "and"; terms: SearchClause[] }[] = [{ type: "and", terms }];
  /** Takes what the pattern matches at the start of the rest. */
  const take = (pattern: RegExp): RegExpExecArray | undefined => {
    const found = pattern.exec(rest);
    if (!found) return undefined;
    rest = rest.slice(found[0].length);
    return found;
  };
  const word = () => (take(/^\S*/) as RegExpExecArray)[0];
  const add = (term: SearchTerm) => {
    terms.push(negated ? { type: "not", term } : term);
    negated = false;
  };
  /** An operator and its value, left alone when they don't fit together. */
  const operator = (): boolean => {
    const before = rest;
    const name = take(/^([a-z]+):(\s*)/i);
    const field = name && OPERATORS[(name[1] as string).toLowerCase()];
    if (field) {
      const phrase = take(/^"((?:\\[\s\S]|[^"\\])*)(?:"|\\?$)/);
      const text = phrase ? quotedText(phrase[1] as string) : word();
      const value = ["has", "is"].includes(field) ? text.toLowerCase() : day(text);
      // "in: total" is two words; "in:travel" is a place.
      if (!(["in", "label"].includes(field) && name[2])) {
        try {
          add(makeTerm(field, FREE.includes(field) ? text : value));
          return true;
        } catch {
          // Words after all.
        }
      }
    }
    rest = before;
    return false;
  };
  while (rest) {
    if (take(/^OR(?!\S)/)) {
      negated = false;
      if (terms.length) {
        terms = [];
        clauses.push({ type: "and", terms });
      }
    } else if (take(/^AND(?!\S)/)) {
      // Everything is looked for together anyway.
    } else if (take(/^NOT(?!\S)/) || take(/^-(?=[^\s-])/)) {
      negated = true;
      rest = rest.trimStart();
      continue;
    } else if (!operator()) {
      const phrase = take(/^"((?:\\[\s\S]|[^"\\])*)(?:"|\\?$)/);
      const value = phrase
        ? quotedText(phrase[1] as string)
        : word().replace(/^\p{P}+|\p{P}+$/gu, "");
      if (value.trim()) add(makeTerm("text", value));
      else negated = false;
    }
    rest = rest.trimStart();
  }
  if (!terms.length && clauses.length > 1) clauses.pop();
  // Only punctuation: look for exactly that, not for everything.
  if (!clauses[0]?.terms.length && source.trim() && !/^[\s"]*$/.test(source))
    clauses[0]?.terms.push(makeTerm("text", source.trim()));
  return { type: "or", clauses };
}
