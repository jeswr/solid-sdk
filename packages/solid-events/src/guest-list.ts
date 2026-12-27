// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The guest list that people who open an event by its link can see. It is one public document that
 * the organiser writes beside the invitation: each guest's name and answer, as schema:RsvpAction,
 * and when the list was opened. For an event that repeats it says who comes on each of its next
 * dates, so an answer there also has the day it is about. No WebID, note, number of extra guests, time of an answer or
 * address of a reply is ever written to it.
 */
import { fetchRdf } from "@jeswr/fetch-rdf";
import type { DataFactory, DatasetCore } from "@rdfjs/types";
import { entities, eventDocumentUrl, RDF, RSVP_RESPONSE, type RsvpData } from "./model.js";
import { dayDate, dayKey, eventDates, lastDate, repeatOf, repliesOn } from "./repeat.js";
import { type Reply, summariseRsvps } from "./summary.js";

const LIST_NAME = "guest-list.ttl";
/** Room for the longest list there can be. */
const LIST_BYTES = 2 * 1024 * 1024;
/** Most guests one list shows, for an event that doesn't repeat. */
export const MAX_LISTED = 500;
/** How many of the next dates the list of an event that repeats covers. */
export const LISTED_DATES = 4;
/** Most guests it shows for each of them. */
export const MAX_LISTED_A_DATE = 300;
const MAX_NAME = 100;

export interface ListedGuest {
  /** Absent when they gave none, or one that would give away how to reach them. */
  name?: string;
  response: RsvpData["response"];
  /** The date that the answer is about, "2027-01-07", when the event repeats. */
  day?: string;
}
export interface GuestList {
  /** Guests who answered before this were not told that others would see it, and are left out. */
  since: Date;
  guests: ListedGuest[];
}

/** Where the list of an event is. */
export const guestListUrl = (eventUrl: string): string =>
  new URL(LIST_NAME, eventDocumentUrl(eventUrl)).href;

/** A name as it may be shown to everyone: one line, and never an address of any kind. */
export function publicName(name: string | undefined): string | undefined {
  const whole = (name ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  // By character, so that an emoji at the end isn't cut in half.
  const line = [...whole].slice(0, MAX_NAME).join("").trim();
  return !line || /@|:\/\/|\bwww\./i.test(line) ? undefined : line;
}

const ORDER = [RSVP_RESPONSE.yes, RSVP_RESPONSE.maybe, RSVP_RESPONSE.no] as readonly string[];
/** By date, by answer and then by name, which says nothing about who answered when. */
function sorted(guests: readonly ListedGuest[]): ListedGuest[] {
  return [...guests].sort(
    (a, b) =>
      (a.day ?? "").localeCompare(b.day ?? "") ||
      ORDER.indexOf(a.response) - ORDER.indexOf(b.response) ||
      +!a.name - +!b.name ||
      (a.name ?? "").localeCompare(b.name ?? ""),
  );
}
export const sameGuests = (a: readonly ListedGuest[], b: readonly ListedGuest[]): boolean => {
  const text = (guests: readonly ListedGuest[]) =>
    JSON.stringify(sorted(guests).map(({ name, response, day }) => [name, response, day]));
  return text(a) === text(b);
};

/** What the list says, from the replies: everyone's latest answer, if it was sent after the list
 * was opened. When the event repeats, that is said for each of its next dates, or its last. */
export function listedGuests(
  replies: readonly Reply[],
  event: Parameters<typeof summariseRsvps>[1] & Partial<Parameters<typeof eventDates>[0]>,
  since: Date,
  now = new Date(),
): ListedGuest[] {
  const listed = (about: readonly Reply[], most: number, day?: string) => {
    const { latest, unverified } = summariseRsvps(about, event, now);
    return sorted(
      [...latest, ...unverified]
        .filter((reply) => +(reply.receivedAt ?? reply.repliedAt) > +since)
        .map(({ displayName, response }) => {
          const name = publicName(displayName);
          return { ...(name && { name }), response, ...(day && { day }) };
        }),
    ).slice(0, most);
  };
  const timing = event as Parameters<typeof eventDates>[0];
  if (!repeatOf(timing)) return listed(repliesOn(replies, undefined), MAX_LISTED);
  const dates = eventDates(timing, { from: now, most: LISTED_DATES });
  if (!dates.length) {
    const last = lastDate(timing);
    if (last) dates.push(last);
  }
  return dates.flatMap(({ day }) => listed(repliesOn(replies, day), MAX_LISTED_A_DATE, day));
}

/** The document, through the generated accessors: each guest is an RsvpAction that says its
 * event, name, answer and date only, so nothing is claimed that the list leaves out. */
export async function serializeGuestList(
  eventUrl: string,
  { since, guests }: GuestList,
  factory: DataFactory,
): Promise<string> {
  const url = guestListUrl(eventUrl);
  // An empty store of the kind the serializer takes.
  const store = entities.Event.build(url, {} as never);
  for (const quad of [...store]) store.delete(quad);
  new entities.Event.Wrapper(url, store, factory).created = since;
  sorted(guests).forEach(({ name, response, day }, index) => {
    const guest = new entities.Rsvp.Wrapper(`${url}#guest-${index + 1}`, store, factory).mark();
    const entry = guest as InstanceType<typeof entities.Rsvp.Wrapper>;
    entry.event = entities.Event.subject(eventDocumentUrl(eventUrl));
    entry.response = response;
    if (name) entry.displayName = name;
    if (day) entry.onDate = dayDate(day);
  });
  return entities.Rsvp.storeToTurtle(store);
}

/** What a list document says. Whoever wrote it, it is bounded and its names are cleaned again. */
export function parseGuestList(
  eventUrl: string,
  dataset: DatasetCore,
  factory: DataFactory,
): GuestList | undefined {
  const url = guestListUrl(eventUrl);
  const since = new entities.Event.Wrapper(url, dataset, factory).created;
  if (!since) return undefined;
  const event = entities.Event.subject(eventDocumentUrl(eventUrl));
  const guests: ListedGuest[] = [];
  const counts = new Map<string | undefined, number>();
  for (const { subject, predicate, object } of dataset) {
    if (predicate.value !== RDF.type || object.value !== entities.Rsvp.typeIri) continue;
    if (guests.length === LISTED_DATES * MAX_LISTED_A_DATE) break;
    if (subject.termType !== "NamedNode" || !subject.value.startsWith(`${url}#`)) continue;
    const entry = new entities.Rsvp.Wrapper(subject.value, dataset, factory);
    if (entry.event !== event || !entry.response) continue;
    const day = entry.onDate && dayKey(entry.onDate);
    const count = counts.get(day) ?? 0;
    if (count === (day ? MAX_LISTED_A_DATE : MAX_LISTED)) continue;
    counts.set(day, count + 1);
    const name = publicName(entry.displayName);
    guests.push({ ...(name && { name }), response: entry.response, ...(day && { day }) });
  }
  return { since, guests: sorted(guests) };
}

/** Read the list as a guest does. Undefined when there is none, or it can't be opened. */
export async function readGuestList(
  fetch: typeof globalThis.fetch,
  eventUrl: string,
  factory: DataFactory,
): Promise<GuestList | undefined> {
  try {
    const { dataset } = await fetchRdf(guestListUrl(eventUrl), { fetch, maxBytes: LIST_BYTES });
    return parseGuestList(eventUrl, dataset, factory);
  } catch (error) {
    const { status } = Object(error) as { status?: unknown };
    if (status === 401 || status === 403 || status === 404) return undefined;
    throw error;
  }
}
