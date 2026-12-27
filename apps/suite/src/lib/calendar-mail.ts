// AUTHORED-BY GPT-6.3 Astra
import { MAX_DESCRIPTION, suggestedText } from "@/apps/calendar/state/new-event";
import { mailbox } from "@/apps/mail/lib/compose/validation";

export interface EmailEvent {
  name: string;
  description: string;
  message: string;
  guest: string;
  truncated?: boolean;
}

// Only one pending handoff, in this tab. No private letter or address in a URL,
// history, web storage, or a prefetch. Ignore a link reopened in another account.
let current: { owner: string; id: string; event: EmailEvent } | undefined;

export function eventFromMail(
  owner: string,
  subject: string,
  link: string,
  text: string,
  sender?: string,
): string {
  const clean = subject.trim().replace(/^(?:(?:re|fw|fwd):\s*)+/i, "");
  const suggested = suggestedText(new URLSearchParams({ name: clean, description: link }));
  const description = suggested.description ?? "";
  const space = Math.max(0, MAX_DESCRIPTION - Array.from(description).length - 2);
  const body = suggestedText(new URLSearchParams({ description: text })).description ?? "";
  const message = Array.from(body).slice(0, space).join("");
  let guest = "";
  try {
    mailbox(sender);
    guest = sender;
  } catch {
    // A display name or a malformed From field isn't an address.
  }
  const id = crypto.randomUUID();
  current = {
    owner,
    id,
    event: {
      name: suggested.name,
      description,
      message,
      guest,
      ...(message.length < body.length ? { truncated: true } : {}),
    },
  };
  return `/calendar/e/new?mail=${id}`;
}

export function eventMail(id: string | null, owner: string): EmailEvent | undefined {
  return current && current.id === id && current.owner === owner ? current.event : undefined;
}

/** Only the exact final line made by Mail can stand in for a link to this app. */
export function emailSource(description: string, origin: string) {
  const split = description.lastIndexOf("\n") + 1;
  const source = description.slice(split);
  const prefix = "From this email: ";
  const page = `${origin}/mail/t/`;
  if (
    !source.startsWith(prefix + page) ||
    !/^[\w-]+$/.test(source.slice(prefix.length + page.length))
  )
    return;
  return { text: description.slice(0, split).trimEnd(), link: source.slice(prefix.length), source };
}
