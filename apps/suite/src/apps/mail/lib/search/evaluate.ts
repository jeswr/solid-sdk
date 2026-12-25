// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { fold } from "./fold";
import { serialiseQuery } from "./serialise";
import type { MessageSummary, SearchQuery, SearchTerm } from "./types";
import { dateBoundary, SearchQueryError } from "./validation";

function validateMessage(message: MessageSummary): void {
  if (
    !message ||
    typeof message.from !== "string" ||
    !Array.isArray(message.to) ||
    ![...message.to].every((recipient) => typeof recipient === "string") ||
    typeof message.subject !== "string" ||
    typeof message.body !== "string" ||
    !Array.isArray(message.folders) ||
    ![...message.folders].every((folder) => typeof folder === "string") ||
    typeof message.hasAttachment !== "boolean" ||
    typeof message.unread !== "boolean" ||
    typeof message.starred !== "boolean" ||
    !Number.isSafeInteger(message.dateSent) ||
    message.dateSent < -62_135_596_800_000 ||
    message.dateSent > 253_402_300_799_999
  ) {
    throw new SearchQueryError("invalid-message");
  }
}

/** "Garden club" and "garden-club" name the same label. */
const folderName = (name: string) =>
  fold(name)
    .trim()
    .replace(/[\s-]+/g, "-");

function matches(term: SearchTerm, message: MessageSummary): boolean {
  const wanted = fold(term.value);
  const includes = (text: string): boolean => fold(text).includes(wanted);
  switch (term.field) {
    case "text":
      return [message.from, ...message.to, message.subject, message.body].some(includes);
    case "from":
      return includes(message.from);
    case "to":
      return message.to.some(includes);
    case "subject":
      return includes(message.subject);
    case "has":
      return message.hasAttachment;
    case "is":
      return term.value === "starred"
        ? message.starred
        : message.unread === (term.value === "unread");
    case "in":
    case "label":
      return message.folders.some((name) => folderName(name) === folderName(term.value));
    case "before":
      return message.dateSent < dateBoundary(term.value);
    case "after":
      return message.dateSent > dateBoundary(term.value);
  }
}

/** Whether the query asks for mail in Trash or Spam, which is left out otherwise. */
export function asksForPutAway(ast: SearchQuery): boolean {
  return ast.clauses.some(({ terms }) =>
    terms.some(
      (term) =>
        term.type === "term" &&
        term.field === "in" &&
        ["trash", "spam"].includes(folderName(term.value)),
    ),
  );
}
/** The words looked for in a message's text, to show where they are. */
export function wantedWords(ast: SearchQuery): string[] {
  return ast.clauses.flatMap(({ terms }) =>
    terms.flatMap((term) => (term.type === "term" && term.field === "text" ? [term.value] : [])),
  );
}

/** Validate the entire AST and summary before short-circuiting boolean evaluation. */
export function evaluateQuery(ast: SearchQuery, message: MessageSummary): boolean {
  serialiseQuery(ast);
  validateMessage(message);
  return ast.clauses.some((clause) =>
    clause.terms.every((term) =>
      term.type === "not" ? !matches(term.term, message) : matches(term, message),
    ),
  );
}
