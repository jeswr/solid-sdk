// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { PUBLIC_SUITE_URL } from "./urls";

/**
 * Only the exact final line made by Mail can stand in for a link to this app. An event made in
 * the installed app names the public website, and still opens here.
 */
export function emailSource(description = "", origin = window.location.origin) {
  const split = description.lastIndexOf("\n") + 1;
  const source = description.slice(split);
  const [, page, thread] =
    /^(?:From this email|Open the email): (.*)\/mail\/t\/([\w-]+)$/.exec(source) ?? [];
  if (!thread || (page !== origin && page !== PUBLIC_SUITE_URL)) return;
  return {
    text: description.slice(0, split).trimEnd(),
    link: `${origin}/mail/t/${thread}`,
    source,
  };
}

/** Mail's line, wherever the person's own notes have moved it. */
const FROM_MAIL = /^(?:From this email|Open the email): \S*\/mail\/t\/[\w-]+\s*$/m;

/**
 * An email is for the person's calendar. Guests get neither its words nor the link to it. Notes
 * typed around the email can't be told from it, so they stay in the calendar too.
 */
export function withoutEmail<T extends { description?: string | undefined }>(event: T): T {
  return FROM_MAIL.test(event.description ?? "") ? { ...event, description: undefined } : event;
}
