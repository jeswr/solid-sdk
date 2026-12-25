// AUTHORED-BY Claude Opus 5.6
import type { CalendarEvent } from "../lib/model";
import { entrySource } from "./selection";
import { type CalendarInfo, localDate } from "./view";

export const INVITE = "Invite people in Events";
/** The most of a description that goes in an address, which servers limit. */
const LONGEST = 2_000;

/**
 * The form of the Events app filled in from an event, to invite people to it. The event itself
 * stays as it is. Undefined for one that isn't the person's own to give away: in someone else's
 * calendar, imported, or one they host in Events already.
 */
export function inviteHref(
  { name, start, end, location, description, uid }: CalendarEvent,
  { shared, imported, hosted }: Pick<CalendarInfo, "shared" | "imported" | "hosted">,
  storageUrl: string,
): string | undefined {
  if (shared || imported || hosted || entrySource(uid, storageUrl)?.href === "/events")
    return undefined;
  const query = new URLSearchParams({ new: "1", name });
  const at = (field: string, date: Date) => query.set(field, date.toISOString());
  if (typeof start === "string") {
    // People are invited to a time: a day by itself says none.
    at("start", new Date(localDate(start).setHours(9)));
    at("end", new Date(localDate(start).setHours(10)));
  } else {
    at("start", start);
    if (end) at("end", new Date(end));
  }
  if (location) query.set("place", location);
  if (description) query.set("description", description.slice(0, LONGEST));
  return `/events?${query}`;
}
