// AUTHORED-BY Claude Opus 5.6
/** Turns the files of a pod into the things a person would say are in it, one item for each. */
import type { PodItem } from "@jeswr/pod-ask";
import { NS } from "@jeswr/suite-vocab";
import { health } from "./health";
import { chats, contact, email, learnNames } from "./people";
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
import { album, mediaLog, money, named, photos, walletCard } from "./records";
import { type PodDocument, type PodOwner, PodSource, typedSubjects } from "./source";
import { bookmark, deck, journal, recipe, textFile, workbook, writing } from "./writing";

export type { PodDocument, PodOwner } from "./source";

/** Classes are in the suite's current spelling: `typedSubjects` turns older ones into it. */
const READERS: readonly (readonly [type: string, reader: ItemReader])[] = [
  [`${NS.SCHEDULING}CalendarEvent`, calendarEvent],
  [`${NS.CAL}Vevent`, calendarEvent],
  [`${NS.SCHEMA}Event`, hostedEvent],
  [`${NS.WF}Task`, task],
  [`${NS.VCARD}Individual`, contact],
  [`${NS.SCHEMA}EmailMessage`, email],
  [`${NS.SCHEMA}Trip`, trip],
  ["https://jeswr.org/ns/journal#Entry", journal],
  [`${NS.SCHEMA}SpreadsheetDigitalDocument`, workbook],
  [`${NS.SCHEMA}PresentationDigitalDocument`, deck],
  [`${NS.POD_DOCS}Document`, writing],
  [`${NS.SCHEMA}DigitalDocument`, walletCard],
  [`${NS.SCHEMA}Place`, place],
  [`${NS.SCHEMA}Recipe`, recipe],
  [`${NS.BOOKMARK}Bookmark`, bookmark],
  [`${NS.SCHEMA}ImageGallery`, album],
  [`${NS.SCHEMA}Photograph`, photos],
  [`${NS.SCHEMA}VideoObject`, photos],
  ["https://jeswr.org/ns/media-log#LogEntry", mediaLog],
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
  if (!dataset) return textFile(document, source);
  const types = new Set([...typedSubjects(dataset).values()].flatMap((found) => [...found]));
  const readers = READERS.filter(([type]) => types.has(type)).map(([, reader]) => reader);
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
  { now, timeZone }: { now: Date; timeZone: string },
): Promise<PodItem[]> {
  const source = new PodSource(documents, owner, now, timeZone);
  learnNames(source);
  const read: PodItem[] = [];
  for (const document of documents) read.push(...(await itemsOf(document, source)));
  // Health first: a record that also has a name is not a second thing.
  const items = [
    ...health(source),
    ...read,
    ...bookings(source),
    ...money(source),
    ...(await chats(source)),
  ];
  const seen = new Set<string>();
  return items.filter(({ url }) => !seen.has(url) && seen.add(url));
}
