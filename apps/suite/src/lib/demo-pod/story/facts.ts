// AUTHORED-BY Claude Opus 5.6
/**
 * The demo persona's story, as plain facts that every app's sample data shares, so the same
 * trip, project and people turn up in each app with the same dates and names. Everything is
 * fictional except city names, and every date is relative to when the demo is opened.
 *
 * Alice Wilder is a designer at Northbank Studio who lives in the fictional town of Merewick.
 * Three things are going on: the Harbour Map, a website that launches at work next week; a long
 * weekend in Lisbon with Maya and Bob, after one in Ghent with Carol, Alice's sister; and the open
 * day at Little Lantern, the community garden where Alice volunteers.
 */
import type { ChipKind, ChipRef } from "@jeswr/suite-sdk/chips/core";
import { DEMO_ROOT, DEMO_WEBID } from "../constants";

export interface Person {
  readonly name: string;
  readonly webId: string;
  readonly email: string;
}
const person = (id: string, name: string): Person => ({
  name,
  webId: `https://${id}.demo.pod/profile/card#me`,
  email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.org`,
});
export const ALICE: Person = {
  name: "Alice Wilder",
  webId: DEMO_WEBID,
  email: "alice.wilder@example.org",
};
/** Everyone with a WebID in the story. Their profiles are served by `people.ts`. */
export const PEOPLE = {
  /** Studio colleague and friend; coming to Lisbon. */
  bob: person("bob", "Bob Meadow"),
  /** Alice's sister; went to Ghent. */
  carol: person("carol", "Carol Wilder"),
  /** Runs Little Lantern garden. */
  dana: person("dana", "Dana Finch"),
  /** Old friend; coming to Lisbon. */
  maya: person("maya", "Maya Quill"),
  /** Studio producer. */
  sam: person("sam", "Sam Briar"),
  /** Garden volunteer and book club host. */
  alex: person("alex", "Alex Fern"),
} as const;
/** The Harbour Map client. A contact with an email address but no WebID. */
export const BRAM = { name: "Bram Kerst", email: "bram@example.org", company: "Open Data Works" };

const DAY = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");
/** The local calendar day, `days` after the day of `now`. */
export function dayFrom(now: number, days = 0): string {
  const date = new Date(now);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
/** `days` after an ISO calendar day. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}
/** How many days one ISO calendar day is after another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY);
}
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** The first given weekday (0 is Sunday) on or after a day. */
const nextWeekday = (day: string, target: number) => addDays(day, (target - weekday(day) + 7) % 7);

export interface StoryDates {
  readonly today: string;
  /** Friday to Sunday, about three weeks ago. */
  readonly ghent: { readonly start: string; readonly end: string };
  /** Friday to Monday, two to three weeks ahead. */
  readonly lisbon: { readonly start: string; readonly end: string };
  /** A weekday this week or next. */
  readonly review: string;
  /** The Harbour Map goes live: a Thursday, one to two weeks ahead. */
  readonly launch: string;
  /** A Saturday morning at Little Lantern, one to two weeks ago, in days ago. */
  readonly gardenDaysAgo: number;
  /** Little Lantern open day: the Saturday after the launch. */
  readonly openDay: string;
}
export function storyDates(now: number): StoryDates {
  const today = dayFrom(now);
  const ghent = nextWeekday(addDays(today, -26), 5);
  const lisbon = nextWeekday(addDays(today, 15), 5);
  const tomorrow = addDays(today, 1);
  const review = [0, 6].includes(weekday(tomorrow)) ? nextWeekday(tomorrow, 1) : tomorrow;
  const launch = nextWeekday(addDays(today, 7), 4);
  return {
    today,
    ghent: { start: ghent, end: addDays(ghent, 2) },
    lisbon: { start: lisbon, end: addDays(lisbon, 3) },
    review,
    launch,
    gardenDaysAgo: 10 + ((weekday(today) - 10 - 6 + 21) % 7),
    openDay: addDays(launch, 2),
  };
}
/** "Friday 8 January", for text inside documents and messages. */
export function longDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}
/** "8 January". */
export function shortDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

/** Booking references shared by Trips and the confirmations in Mail. */
export const BOOKINGS = { flight: "EX4Q8R", stay: "STAY42", ghentTrain: "RAIL88" } as const;

const ref = (path: string, kind: ChipKind, label: string, app?: string): ChipRef => ({
  iri: `${DEMO_ROOT}${path}`,
  kind,
  label,
  ...(app ? { app } : {}),
});
const doc = (slug: string, label: string) => ref(`docs/${slug}.ttl#it`, "doc", label);
const note = (slug: string, label: string) => ref(`notes/${slug}.ttl#it`, "note", label);
const sheet = (slug: string, label: string) => ref(`sheets/${slug}/`, "sheet", label);
const event = (path: string, label: string) => ref(`calendar/${path}.ttl#it`, "event", label);
const task = (project: string, id: string, label: string) =>
  ref(`tasks/projects/${project}/${id}.ttl#it`, "task", label);

/** Everything the story's items link to. The addresses are the ones the apps' own stores give. */
export const LINKS = {
  launchPlan: doc("launch", "Launch plan"),
  brief: doc("harbour-map-brief", "Harbour Map brief"),
  openDayPlan: doc("open-day-plan", "Open day plan"),
  ghentDiary: doc("three-days-in-ghent", "Three days in Ghent"),
  reviewNotes: note("design-review-notes", "Design review notes"),
  packing: note("packing-for-lisbon", "Packing for Lisbon"),
  lisbonIdeas: note("lisbon-ideas", "Lisbon ideas"),
  planting: note("planting-day", "Planting day"),
  gifts: note("gift-ideas", "Gift ideas"),
  projectBudget: sheet("harbour-map-budget", "Harbour Map budget"),
  tripCosts: sheet("lisbon-costs", "Lisbon costs"),
  rota: sheet("open-day-rota", "Open day rota"),
  review: event("work/design", "Design review"),
  launch: event("work/launch", "Harbour Map goes live"),
  lisbon: event("personal/lisbon", "Lisbon with Maya and Bob"),
  ghent: event("personal/trip", "Ghent with Carol"),
  openDay: event("personal/open-day", "Little Lantern open day"),
  labelsTask: task("harbour-map", "map-labels", "Fix the map labels on small screens"),
  slidesTask: task("harbour-map", "launch-slides", "Finish the launch slides"),
  insuranceTask: task("lisbon-weekend", "insurance", "Renew travel insurance"),
  posterTask: task("little-lantern-open-day", "poster", "Print the open day poster"),
  launchDeck: ref("slides/sample-studio.ttl", "link", "Harbour Map launch slides", "slides"),
  gardenDeck: ref("slides/sample-garden.ttl", "link", "A greener neighbourhood", "slides"),
  ghentAlbum: ref("photos/albums/ghent-trip.ttl", "link", "Ghent trip photos", "photos"),
  gardenAlbum: ref("photos/albums/garden.ttl", "link", "Garden photos", "photos"),
  trips: ref("trips/", "link", "Lisbon bookings", "trips"),
  money: ref("money/", "link", "Money", "money"),
  projectRoom: ref("chat/rooms/harbour-map/", "link", "Harbour Map chat", "chat"),
  lisbonRoom: ref("chat/rooms/lisbon-weekend/", "link", "Lisbon weekend chat", "chat"),
  gardenRoom: ref("chat/rooms/little-lantern/", "link", "Little Lantern chat", "chat"),
} as const satisfies Record<string, ChipRef>;
/** Paths of the base seed's placeholders that the story replaces. */
export const REPLACED =
  /^(?:docs\/launch|notes\/weekend\.ttl$|calendar\/personal\/.|calendar\/work\/(?:planning|design)\.ttl$)/;
