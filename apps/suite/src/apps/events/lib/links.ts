// AUTHORED-BY Claude Opus 5.6
import type { Invitation } from "@jeswr/solid-events";
import { decodeRef, encodeRef } from "@/lib/refs";
import { placeOf, type WhenWhere } from "./changes";
import { period } from "./format";
import type { EventFilter } from "./forms";

export type EventsView = EventFilter | "invited";
export const VIEWS: readonly { view: EventsView; label: string; heading: string }[] = [
  { view: "upcoming", label: "Upcoming", heading: "Upcoming events" },
  { view: "invited", label: "Invited", heading: "Invitations" },
  { view: "past", label: "Past", heading: "Past events" },
  { view: "drafts", label: "Drafts", heading: "Drafts" },
  { view: "cancelled", label: "Cancelled", heading: "Cancelled events" },
];

/** Where the app is: a list, one of the person's own events, or an invitation from someone else. */
export interface Place {
  view: EventsView;
  event?: string | undefined;
  invitation?: string | undefined;
}
export function eventsHref({ view, event, invitation }: Place): string {
  const query = new URLSearchParams();
  if (view !== "upcoming") query.set("show", view);
  if (event) query.set("event", encodeRef(event));
  if (invitation) query.set("invitation", encodeRef(invitation));
  const search = query.toString();
  return search ? `/events?${search}` : "/events";
}
export function readPlace(query: Pick<URLSearchParams, "get">): Place {
  const ref = (key: string) => {
    try {
      const value = query.get(key);
      return value ? decodeRef(value) : undefined;
    } catch {
      return undefined;
    }
  };
  const show = query.get("show");
  return {
    view: VIEWS.find(({ view }) => view === show)?.view ?? "upcoming",
    event: ref("event"),
    invitation: ref("invitation"),
  };
}

/** A street address, or a place's name when that is all there is, on a map. */
export const mapHref = (place: string): string =>
  `https://www.openstreetmap.org/search?${new URLSearchParams({ query: place })}`;

/** The page a guest opens, signed in or not. */
export function guestPage(url: string, origin: string): string {
  const page = new URL("/events/view", origin);
  page.searchParams.set("event", url);
  return page.href;
}
const query = (fields: Record<string, string>) =>
  Object.entries(fields)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
/** Several people aren't shown each other's addresses. */
const addressed = (to: readonly string[], subject: string, lines: (string | undefined | false)[]) =>
  `mailto:${to.length === 1 ? encodeURIComponent(to[0] as string) : ""}?${query({
    bcc: to.length > 1 ? to.join(",") : "",
    subject,
    body: lines.filter(Boolean).join("\n\n"),
  })}`;
/** A draft for the person's own mail program. Nothing is sent until they send it there. */
export function invitationEmail(
  event: Invitation,
  link: string,
  to: readonly string[] = [],
): string {
  const place = placeOf(event);
  return addressed(to, `Invitation: ${event.name}`, [
    `You're invited to ${event.name}.`,
    `When: ${period(event)}`,
    place && `Where: ${place}`,
    event.visibility === "link"
      ? `See the details and reply here, no account needed:\n${link}`
      : `See the details and reply here. Sign in with the account I invited:\n${link}`,
  ]);
}
/** The same, to say that an event is off. */
export function cancellationEmail(event: Invitation, to: readonly string[] = []): string {
  return addressed(to, `Cancelled: ${event.name}`, [
    `${event.name} is cancelled.`,
    `It was planned for: ${period(event)}`,
  ]);
}
/** The same, to say what is new about when and where it is. */
export function changeEmail(
  event: Invitation,
  before: WhenWhere,
  link: string,
  to: readonly string[] = [],
): string {
  const now = placeOf(event);
  const [when, then] = [period(event), period(before)];
  return addressed(to, `Changed: ${event.name}`, [
    `${event.name} has changed.`,
    `When: ${when}${when === then ? "" : `\n(It was: ${then})`}`,
    now &&
      `Where: ${now}${placeOf(before) && placeOf(before) !== now ? `\n(It was: ${placeOf(before)})` : ""}`,
    event.onlineUrl && `Online: ${event.onlineUrl}`,
    `Is your reply still right? You can change it here:\n${link}`,
  ]);
}
/** An empty message to the guests, for whatever the host wants to say. */
export function guestsEmail(event: Invitation, link: string, to: readonly string[] = []): string {
  return addressed(to, event.name, [`\n\n${event.name}\n${period(event)}\n${link}`]);
}
/** A file name for an event's calendar file, on any system. */
export function calendarFileName(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "event"}.ics`;
}
