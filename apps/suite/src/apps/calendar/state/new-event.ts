// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { SharingPerson } from "@jeswr/suite-ui";
import type { CalendarEvent } from "../lib/model";

export const MAX_NAME = 500;
export const MAX_DESCRIPTION = 10_000;

/** At most `limit` characters, never half of one. */
const cut = (text: string, limit: number) =>
  Array.from(text.slice(0, 2 * limit))
    .slice(0, limit)
    .join("");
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
  const name = plain(cut(params.get("name") ?? params.get("title") ?? "", 2 * MAX_NAME)).replace(
    /\s+/g,
    " ",
  );
  const description = plain(
    cut(params.get("description") ?? params.get("text") ?? "", 2 * MAX_DESCRIPTION),
  ).trim();
  return {
    name: cut(name.trim(), MAX_NAME),
    ...(description ? { description: cut(description, MAX_DESCRIPTION) } : {}),
  };
}

/** A single mailbox for an invitation draft. Never accept a list or any mail headers here. */
export function guestEmail(value: string): string | undefined {
  const email = value.trim().replace(/^mailto:/i, "");
  return email.length <= 254 && /^[\w.+!'-]+@[\w-]+(?:\.[\w-]+)+$/.test(email) ? email : undefined;
}

export interface GuestList {
  people: readonly SharingPerson[];
  emails: readonly string[];
}

function recipients(value: string): unknown[] {
  if (!value.trimStart().startsWith("[")) return value.split(/[,;\n]/);
  try {
    return JSON.parse(value);
  } catch {
    return [null];
  }
}

/** A list from Mail is a suggestion, never permission to send or to look up a profile.
 * Show the actual address for review. A supplied display name would prove nothing. */
export function suggestedGuests(
  params: Pick<URLSearchParams, "getAll">,
  owner: string,
): GuestList & { omitted: boolean } {
  const people = new Set<string>();
  const emails = new Map<string, string>();
  let omitted = false;
  let remaining = 16_384;
  for (const key of ["people", "guests", "guest"]) {
    for (const input of params.getAll(key)) {
      remaining -= input.length;
      if (remaining < 0) {
        omitted = true;
        break;
      }
      for (const person of recipients(input)) {
        const fields = person as Record<string, unknown> | null;
        const raw =
          typeof person === "string" ? person : (fields?.webId ?? fields?.email ?? fields?.address);
        if (typeof raw !== "string" || raw.length > 2_000 || people.size + emails.size >= 50) {
          omitted = true;
          continue;
        }
        const value = raw.trim();
        if (!value) continue;
        const email = guestEmail(value.match(/<([^<>]+)>$/)?.[1] ?? value);
        if (email) {
          if (!emails.has(email.toLowerCase())) emails.set(email.toLowerCase(), email);
          continue;
        }
        if (!/^https?:\/\//i.test(value) || /[\s\p{Cc}\\?]/u.test(value) || !URL.canParse(value)) {
          omitted = true;
          continue;
        }
        const account = new URL(value);
        if (account.username || account.password) omitted = true;
        else if (account.href !== owner) people.add(account.href);
      }
    }
  }
  return {
    people: Array.from(people, (webId) => ({ webId })),
    emails: [...emails.values()],
    omitted,
  };
}
