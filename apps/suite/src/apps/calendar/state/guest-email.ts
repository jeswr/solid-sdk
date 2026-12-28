// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { CalendarEvent } from "../lib/model";
import { guestEmail } from "./new-event";
import { eventDateRange, recurrenceSummary } from "./view";

/** An invitation that the person looks over here and then sends in their own mail app. */
export interface EmailDraft {
  label: string;
  recipients: string;
  /** Guests get a link to reply. Without it they only get the title, time and place. */
  link: boolean;
  /** Open the person's mail app or explain which addresses need checking. */
  open(recipients: string): string | undefined;
}

/** Each address once, in the order typed, or what is wrong with them. */
export function emailRecipients(value: string, most: number): string[] | string {
  const addresses = value.split(/[,\n]\s*/);
  if (addresses.length > most) return `Invite up to ${most} people at a time.`;
  const to = new Map<string, string>();
  for (const address of addresses) {
    const email = guestEmail(address);
    if (!email) return "Check the email addresses. Separate them with commas.";
    to.set(email.toLowerCase(), email);
  }
  return [...to.values()];
}

/** A draft in the person's email app. Only the title, time and place go with it.
 * The time shown by eventDateRange is always in this device's time zone. */
export function guestInvitation(event: CalendarEvent, addresses: readonly string[]): string {
  const subject = `Invitation: ${event.name.replace(/\s+/g, " ")}`;
  const when = [
    eventDateRange(event),
    typeof event.start !== "string" && Intl.DateTimeFormat().resolvedOptions().timeZone,
  ]
    .filter(Boolean)
    .join(" ");
  const body = [when, event.recurrence && recurrenceSummary(event.recurrence), event.location]
    .filter(Boolean)
    .join("\r\n");
  const to = addresses.length === 1 ? encodeURIComponent(addresses[0] as string) : "";
  const bcc = to ? "" : `bcc=${encodeURIComponent(addresses.join(","))}&`;
  return `mailto:${to}?${bcc}subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
