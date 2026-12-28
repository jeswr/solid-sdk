// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { CalendarEvent } from "../lib/model";
import { isEntryDocument } from "./add-to-calendar";
import { editorHref } from "./editing";
import { invitationDocument } from "./invitation";
import { entrySource } from "./selection";
import { type CalendarInfo, localDate } from "./view";

export const INVITE = "Invite people in Events";
/** The most of a text that goes in an address, as it is written there: servers limit both. */
const LONGEST = { name: 1_000, place: 1_000, description: 3_000 };
/** The text, or as much of its start as fits, and then "…". */
function shortened(text: string, most: number): string {
  const size = (part: string) => new URLSearchParams({ "": part }).toString().length;
  if (size(text) <= most) return text;
  let kept = "";
  let used = size("…");
  // Whole characters: half an emoji is none.
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    used += size(segment) - 1;
    if (used > most) break;
    kept += segment;
  }
  return `${kept.trimEnd()}…`;
}

/**
 * Invite guests on the saved appointment itself where possible. A whole day or a series needs
 * a separate timed invitation. Never share someone else's calendar, an import or a hosted event.
 */
export function inviteHref(
  { name, start, end, location, description, uid, recurrence }: CalendarEvent,
  { shared, imported, hosted }: Pick<CalendarInfo, "shared" | "imported" | "hosted">,
  storageUrl: string,
  saved?: { url: string; back: string },
): string | undefined {
  if (shared || imported || hosted || entrySource(uid, storageUrl)?.href === "/events")
    return undefined;
  if (
    saved &&
    !recurrence &&
    typeof start !== "string" &&
    !isEntryDocument(saved.url) &&
    !invitationDocument(uid)
  )
    return `${editorHref(saved.url, start, saved.back)}&focus=guests`;
  const query = new URLSearchParams({ new: "1", name: shortened(name, LONGEST.name) });
  const at = (field: string, date: Date) => query.set(field, date.toISOString());
  if (typeof start === "string") {
    // People are invited to a time: a day by itself says none.
    at("start", new Date(localDate(start).setHours(9)));
    at("end", new Date(localDate(start).setHours(10)));
  } else {
    at("start", start);
    if (end) at("end", new Date(end));
  }
  if (location) query.set("place", shortened(location, LONGEST.place));
  // A message copied from Mail is for the calendar, not a public invitation.
  if (description && !/(?:From this email|Open the email): \S*\/mail\/t\//.test(description))
    query.set("description", shortened(description, LONGEST.description));
  return `/events?${query}`;
}
/** What the new event there doesn't take over; undefined when that is nothing. */
export function inviteNote({ start, end, recurrence }: CalendarEvent): string | undefined {
  const notes: string[] = [];
  if (recurrence) notes.push("Only one date goes there, without the repeats.");
  if (typeof start === "string") {
    const days = typeof end === "string" && +localDate(end) - +localDate(start) > 36 * 3_600_000;
    notes.push(
      days
        ? "Only the first day goes there, from 9:00 to 10:00 until you change it."
        : "The new one is from 9:00 to 10:00 until you change it.",
    );
  }
  return notes.length ? notes.join(" ") : undefined;
}
