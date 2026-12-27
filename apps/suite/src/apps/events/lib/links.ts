// AUTHORED-BY Claude Opus 5.6
import type { Invitation } from "@jeswr/solid-events";
import { decodeRef, encodeRef } from "@/lib/refs";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { period, zone } from "./format";
import { defaultTimes, type EventFilter } from "./forms";
import { planChange, planOf } from "./invitations";
import type { KeptForm } from "./kept-form";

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

/** What a link to a new event can fill in. Times are ISO dates. */
export interface NewEventDetails {
  name?: string | undefined;
  start?: string | undefined;
  end?: string | undefined;
  place?: string | undefined;
  description?: string | undefined;
}
/** The longest that the form takes of each. */
const LONGEST = { name: 200, place: 500, description: 20_000 };
/**
 * The details of a new event that a link such as /events?new=1&name=…&start=… asks for. They only
 * fill in the form: nothing is saved, and nobody is invited, until the person says so.
 */
export function readNewEvent(
  query: Pick<URLSearchParams, "get">,
): KeptForm["template"] | undefined {
  if (!query.get("new")) return undefined;
  const text = (key: keyof typeof LONGEST) =>
    query.get(key)?.trim().slice(0, LONGEST[key]) || undefined;
  const date = (key: "start" | "end") => {
    const text = query.get(key) ?? "";
    // A day by itself is that day here, not in Greenwich.
    const value = new Date(/^\d{4}-\d\d-\d\d$/.test(text) ? `${text}T00:00` : text);
    return Number.isNaN(+value) ? undefined : value;
  };
  const usual = defaultTimes(new Date());
  const startDate = date("start");
  const end = date("end");
  return {
    name: text("name"),
    location: text("place"),
    description: text("description"),
    startDate: startDate ?? usual.start,
    endDate: startDate ? (end && end > startDate ? end : undefined) : usual.end,
  };
}

/** A street address on a map. */
export const mapHref = (place: string): string =>
  `https://www.openstreetmap.org/search?${new URLSearchParams({ query: place })}`;

/** The page a guest opens, signed in or not. */
export function guestPage(url: string, origin = window.location.origin): string {
  const suite = process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? PUBLIC_SUITE_URL : origin;
  const page = new URL(`${suite}/events/view`);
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
  const place = [event.location, event.address].filter(Boolean).join(", ");
  return addressed(to, `Invitation: ${event.name}`, [
    `You're invited to ${event.name}.`,
    `When: ${period(event)} (${zone(event.startDate)})`,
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
    `It was planned for: ${period(event)} (${zone(event.startDate)})`,
  ]);
}
/** The same, to say what is different now from the event as it was. */
export function changeEmail(
  before: Invitation,
  event: Invitation,
  link: string,
  to: readonly string[] = [],
): string {
  const change = planChange(planOf(before), event);
  const now = planOf(event).where;
  return addressed(to, `Changed: ${event.name}`, [
    `The plan for ${event.name} has changed.`,
    `When: ${period(event)} (${zone(event.startDate)})${change?.when ? ` (it was ${period(before)})` : ""}`,
    now && `Where: ${now}`,
    `See the details, and change your reply if you need to:\n${link}`,
  ]);
}
/** An empty note to the guests, with the link at the end. */
export function noteEmail(event: Invitation, link: string, to: readonly string[] = []): string {
  return addressed(to, event.name, ["\n", `The event page:\n${link}`]);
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
