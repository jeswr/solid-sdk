// AUTHORED-BY Claude Opus 5.6
import type { CalendarEvent } from "../lib/model";

export const MAX_NAME = 500;
export const MAX_DESCRIPTION = 10_000;

/** At most `limit` characters, never half of one. */
const cut = (text: string, limit: number) => Array.from(text).slice(0, limit).join("");
/** Characters that show nothing, or that turn the text around them, have no use in a link. */
const plain = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what is taken out
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");

/**
 * The name and description that the address of the new-event page suggests, as when Mail links to
 * it. Anyone can write such a link, so they are plain text of a bounded size in a form that is
 * saved only when the person does.
 */
export function suggestedText(
  params: Pick<URLSearchParams, "get">,
): Pick<CalendarEvent, "name" | "description"> {
  // Cut before anything reads it all; cut again because a line ending can become one character.
  const name = plain(cut(params.get("name") ?? "", 2 * MAX_NAME)).replace(/\s+/g, " ");
  const description = plain(cut(params.get("description") ?? "", 2 * MAX_DESCRIPTION)).trim();
  return {
    name: cut(name.trim(), MAX_NAME),
    ...(description ? { description: cut(description, MAX_DESCRIPTION) } : {}),
  };
}
