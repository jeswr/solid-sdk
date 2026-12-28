// AUTHORED-BY Claude Opus 5.6
import type { ConversationTurn } from "@jeswr/agent-model";

/**
 * What the owner can ask of the newest answer with one click. It is sent as a message of theirs,
 * in words that anyone reading the conversation understands, and any agent can answer it.
 */
export const ANOTHER_ANSWER = [
  { label: "Try again", words: "Give me another answer to that." },
  { label: "Shorter", words: "Make that answer shorter." },
  { label: "More detail", words: "Go into more detail." },
] as const;

export const asksAnother = (words: string) =>
  ANOTHER_ANSWER.some((another) => another.words === words.trim());

/**
 * Whether another answer makes sense: the agent spoke last, in words. A request to approve is
 * changed on its card, and a command has no other answer.
 */
export function canAnswerAgain(turns: readonly ConversationTurn[]): boolean {
  const newest = turns.at(-1);
  if (newest?.role !== "agent" || !newest.text.trim() || newest.refersToProposal.length)
    return false;
  const asked = turns.findLast(({ role }) => role === "owner");
  return asked !== undefined && !/^\s*\/(?:stop|remember|propose)\b/i.test(asked.text);
}
