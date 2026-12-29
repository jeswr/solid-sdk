// AUTHORED-BY Claude Opus 5.6
/** Turns the files of a pod into the things a person would say are in it, one item for each. */
import type { PodItem } from "@jeswr/pod-ask";
import { MEAL_PLAN_CLASS } from "@jeswr/solid-recipe";
import { NS } from "@jeswr/suite-vocab";
import { health } from "./health";
import { music } from "./music";
import { CONTACT_CLASSES, CONTACTS, chats, contact, email, learnNames } from "./people";
import {
  bookings,
  calendarEvent,
  hostedEvent,
  type ItemReader,
  place,
  type RdfDocument,
  task,
  trip,
} from "./plans";
import { ownProfile } from "./profile";
import { album, mediaLog, money, named, photos, walletCard } from "./records";
import {
  type PodDocument,
  type PodOwner,
  PodSource,
  type Registered,
  typedSubjects,
} from "./source";
import { bookmark, deck, journal, mealPlan, recipe, textFile, workbook, writing } from "./writing";

export type { PodDocument, PodOwner, Registered } from "./source";

/**
 * Classes are in the suite's current spelling: `typedSubjects` turns older ones into it. Each is
 * read in the folders where its app keeps it.
 */
const READERS: readonly (readonly [
  type: string,
  reader: ItemReader,
  folders: readonly string[],
  /** Other classes that its folder can be registered as. */
  also?: readonly string[],
])[] = [
  [`${NS.SCHEDULING}CalendarEvent`, calendarEvent, ["calendar", "events"]],
  [`${NS.CAL}Vevent`, calendarEvent, ["calendar", "events"]],
  [`${NS.SCHEMA}Event`, hostedEvent, ["events", "calendar"]],
  [`${NS.WF}Task`, task, ["tasks", "pod-tasks"], [`${NS.WF}Tracker`]],
  [`${NS.VCARD}Individual`, contact, CONTACTS, CONTACT_CLASSES],
  [`${NS.SCHEMA}EmailMessage`, email, ["mail"]],
  [`${NS.SCHEMA}Trip`, trip, ["trips"]],
  ["https://jeswr.org/ns/journal#Entry", journal, ["journal"]],
  [`${NS.SCHEMA}SpreadsheetDigitalDocument`, workbook, ["sheets"]],
  [`${NS.SCHEMA}PresentationDigitalDocument`, deck, ["slides"]],
  [`${NS.POD_DOCS}Document`, writing, ["notes", "pod-notes", "docs", "pod-docs"]],
  [`${NS.SCHEMA}DigitalDocument`, walletCard, ["wallet"]],
  [`${NS.SCHEMA}Place`, place, ["places"]],
  [`${NS.SCHEMA}Recipe`, recipe, ["recipes"]],
  [MEAL_PLAN_CLASS, mealPlan, ["meal-plans"]],
  [`${NS.BOOKMARK}Bookmark`, bookmark, ["bookmarks"]],
  [`${NS.SCHEMA}ImageGallery`, album, ["photos"]],
  [`${NS.SCHEMA}Photograph`, photos, ["photos"]],
  [`${NS.SCHEMA}VideoObject`, photos, ["photos"]],
  ["https://jeswr.org/ns/media-log#LogEntry", mediaLog, ["media"]],
];
/** Files that belong to an item which another file stands for, or that no person would ask for. */
const PARTS = new Set([
  `${NS.SCHEDULING}Calendar`,
  `${NS.WF}Tracker`,
  `${NS.OA}Annotation`,
  `${NS.VCARD}Group`,
  `${NS.VCARD}AddressBook`,
  `${NS.POD_CHAT}ChatRoom`,
  `${NS.MEETING}LongChat`,
  `${NS.AS}Note`,
  `${NS.AS}Like`,
  `${NS.AS}Collection`,
  `${NS.SCHEMA}Conversation`,
  `${NS.SCHEMA}Collection`,
  `${NS.SIOC}Thread`,
  "https://jeswr.org/ns/places#Visit",
  "https://jeswr.org/ns/places#Journey",
]);
const isPart = (type: string) =>
  PARTS.has(type) || type.startsWith(NS.FINANCE) || type.endsWith("Reservation");

async function itemsOf(document: PodDocument, source: PodSource): Promise<PodItem[]> {
  const { dataset } = document;
  // Chat reads its rooms itself, and knows who may write where.
  if (source.path(document.url).startsWith("chat/") || source.isInRoom(document.url)) return [];
  if (!dataset) return textFile(document, source);
  const types = new Set([...typedSubjects(dataset).values()].flatMap((found) => [...found]));
  const readers = READERS.filter(
    ([type, , folders, also = []]) =>
      types.has(type) && source.isKept(document.url, folders, [type, ...also]),
  ).map(([, reader]) => reader);
  const rdf: RdfDocument = { ...document, dataset };
  for (const reader of new Set(readers))
    try {
      const items = await reader(rdf, source);
      if (items.length) return items;
    } catch {
      // A file that its own app could not show either: leave it out, and keep the rest.
    }
  return readers.length || [...types].some(isPart) ? [] : named(rdf, source);
}

export async function podItems(
  documents: readonly PodDocument[],
  owner: PodOwner,
  {
    now,
    timeZone,
    registered,
  }: { now: Date; timeZone: string; registered?: readonly Registered[] },
): Promise<PodItem[]> {
  const source = new PodSource(documents, owner, now, timeZone, registered);
  learnNames(source);
  const read: PodItem[] = [];
  for (const document of documents) read.push(...(await itemsOf(document, source)));
  // Health first: a record that also has a name is not a second thing.
  const items = [
    ...health(source),
    ...read,
    ...bookings(source),
    ...money(source),
    ...music(source),
    ...ownProfile(source),
    ...(await chats(source)),
  ];
  const seen = new Set<string>();
  return items.filter(({ url }) => !seen.has(url) && seen.add(url));
}
