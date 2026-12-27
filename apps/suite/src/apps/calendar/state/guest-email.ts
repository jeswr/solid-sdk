// AUTHORED-BY GPT-6.3 Astra
import { key, mailbox } from "@/apps/mail/lib/compose/validation";
import type { CalendarEvent } from "../lib/model";
import { eventDateRange, recurrenceSummary } from "./view";

export class GuestError extends Error {}

/** Calendar events have no email-address field. Keep recipients out of the event,
 * even for calendars that are private today. */
export function guestAddresses(value: string): string[] {
  if (!value.trim()) return [];
  const people = new Map<string, string>();
  for (const part of value.split(",")) {
    const address = part.trim();
    try {
      mailbox(address);
    } catch {
      throw new GuestError("Enter an email address for each guest.");
    }
    people.set(key(address), address);
  }
  return [...people.values()];
}

/** A draft in the person's email app. Only the public details go with it.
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
