// AUTHORED-BY Claude Opus 5.6
import { Lexer } from "n3";

/**
 * The number pattern of n3's lexer, written so that a digit run has one way to match.
 * n3 spells whole numbers and decimals together as `\d*(\.)?\d+`, which tries every split
 * of the run before giving up. The capture groups mark doubles and decimals, as n3 reads them.
 */
export const NUMBER =
  /^[-+]?(?:(\d+\.\d*|\.?\d+)[eE][-+]?\d+|\d*(\.)\d+|\d+)(?=\.?[,;:\s#()[\]{}"'<>])/;

/** The lexer n3's parser would create for `format`, reading numbers with {@link NUMBER}. */
export function createLexer(format?: string): Lexer {
  // N-Triples and N-Quads have no bare numbers, so their lexer has no number pattern to replace.
  if (format === "application/n-triples" || format === "application/n-quads")
    return new Lexer({ lineMode: true });
  const lexer = new Lexer({ n3: false });
  // n3 has no option for this. A release that renames the field fails test/bounded-work.test.ts.
  Reflect.set(lexer, "_number", NUMBER);
  return lexer;
}
