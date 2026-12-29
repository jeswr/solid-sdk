// AUTHORED-BY Claude Opus 5.6
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { canonicalize, NS } from "@jeswr/suite-vocab";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import type { AgentSettings } from "./settings.js";
import type { PodWorkspace } from "./workspace.js";

/** What the suite's apps keep, in the owner's words, by the class each app registers. */
const KINDS: readonly { label: string; folder?: string; classes: readonly string[] }[] = [
  { label: "files", folder: "drive/", classes: [`${NS.POD_DRIVE}DriveRoot`] },
  { label: "documents", folder: "docs/", classes: [`${NS.POD_DOCS}Document`] },
  {
    label: "notes",
    folder: "notes/",
    classes: [`${NS.SCHEMA}TextDigitalDocument`, `${NS.SCHEMA}NoteDigitalDocument`],
  },
  {
    label: "bookmarks",
    folder: "bookmarks/",
    classes: ["http://www.w3.org/2002/01/bookmark#Bookmark", `${NS.BOOKMARK}Bookmark`],
  },
  {
    label: "calendar events",
    folder: "calendar/",
    classes: [`${NS.SCHEMA}Event`, `${NS.CAL}Vevent`, `${NS.SCHEDULING}CalendarEvent`],
  },
  {
    label: "tasks",
    folder: "tasks/",
    classes: [`${NS.WF}Task`, `${NS.WF}Tracker`, `${NS.CAL}Vtodo`, `${NS.SCHEDULING}Task`],
  },
  {
    label: "contacts",
    folder: "contacts/",
    classes: [`${NS.VCARD}AddressBook`, `${NS.VCARD}Individual`],
  },
  {
    label: "health records",
    folder: "health/",
    classes: ["Observation", "Condition", "VitalSign", "MedicationStatement"].map(
      (name) => NS.HEALTH + name,
    ),
  },
  // Other apps' things, by the suite's own folder names. A label says how a folder is laid out
  // where that saves the model from looking.
  { label: "bank accounts", folder: "money/accounts/", classes: [] },
  {
    label: "spending and income, one file for each month",
    folder: "money/transactions/",
    classes: [],
  },
  { label: "budgets", folder: "money/budgets/", classes: [] },
  { label: "email", folder: "mail/", classes: [`${NS.SCHEMA}EmailMessage`] },
  {
    label: "chat conversations",
    folder: "chat/rooms/",
    classes: [`${NS.POD_CHAT}ChatRoom`, `${NS.MEETING}LongChat`],
  },
  { label: "trips and bookings", folder: "trips/", classes: [`${NS.SCHEMA}Trip`] },
  { label: "events to go to or host", folder: "events/", classes: [] },
  { label: "journal", folder: "journal/", classes: ["https://jeswr.org/ns/journal#Entry"] },
  { label: "recipes", folder: "recipes/", classes: [`${NS.SCHEMA}Recipe`] },
  {
    label: "spreadsheets",
    folder: "sheets/",
    classes: [`${NS.SCHEMA}SpreadsheetDigitalDocument`],
  },
  {
    label: "presentations",
    folder: "slides/",
    classes: [`${NS.SCHEMA}PresentationDigitalDocument`],
  },
  { label: "passports, cards and memberships", folder: "wallet/", classes: [] },
  { label: "saved places", folder: "places/", classes: [] },
  { label: "photos and albums", folder: "photos/", classes: [`${NS.SCHEMA}ImageGallery`] },
  {
    label: "films, series and books, and when they were finished",
    folder: "media/",
    classes: ["https://jeswr.org/ns/media-log#LogEntry"],
  },
  { label: "music", folder: "music/", classes: [] },
  { label: "whiteboards", folder: "whiteboards/", classes: [] },
  { label: "published pages", folder: "publish/", classes: [] },
  { label: "forms and their answers", folder: "forms/", classes: [] },
  { label: "books", folder: "media/books/", classes: [`${NS.SCHEMA}Book`] },
  { label: "work and education", folder: "work/", classes: [`${NS.SCHEMA}OrganizationRole`] },
];
const MAX_PLACES = 40;
const MAX_INDEX_BYTES = 1024 * 1024;
const REFRESH_MS = 10 * 60_000;
/**
 * Any app can register an address, and words in one could read as an instruction. So they are
 * short, must exist, and reach the model only as data beside the conversation.
 */
const PLAIN = /^https?:\/\/[A-Za-z0-9._~:/%@+-]{1,200}$/;

class Registration extends TermWrapper {
  iris(name: string) {
    return SetFrom.subjectPredicate(
      this,
      NS.SOLID + name,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}

export interface Place {
  readonly label: string;
  readonly url: string;
}

/** Where each app's items are: the owner's type index first, then the usual folders. */
export async function appPlaces(
  workspace: PodWorkspace,
  privateTypeIndex: string,
): Promise<Place[]> {
  const { storage, root } = workspace;
  const places = new Map<string, Place>();
  const add = (label: string, url: string) => {
    if (places.size < MAX_PLACES && PLAIN.test(url) && isWithinPodScope(root, url))
      places.set(`${label} ${url}`, { label, url });
  };
  const exists = (url: string) =>
    storage.head(url).then(
      () => true,
      () => false,
    );
  const { dataset } = await storage.readRdf(privateTypeIndex, {
    revalidate: true,
    maxBytes: MAX_INDEX_BYTES,
  });
  const index = new Store([...dataset]);
  const type = DataFactory.namedNode(`${NS.RDF}type`);
  for (const term of index.getSubjects(
    type,
    DataFactory.namedNode(`${NS.SOLID}TypeRegistration`),
    null,
  )) {
    const registration = new Registration(term, index, DataFactory);
    const classes = [...registration.iris("forClass")].map(canonicalize);
    const kind = KINDS.find((candidate) => classes.some((c) => candidate.classes.includes(c)));
    if (!kind) continue;
    for (const name of ["instanceContainer", "instance"])
      for (const url of registration.iris(name)) add(kind.label, url);
  }
  const found = await Promise.all(
    [...places].map(async ([key, { url }]) => {
      return (await exists(url)) ? [] : [key];
    }),
  );
  for (const key of found.flat()) places.delete(key);
  const known = new Set([...places.values()].map(({ url }) => url));
  const folders = new Set<string>();
  for await (const entry of storage.listAll(root, { maxBytes: MAX_INDEX_BYTES }))
    if (entry.kind === "container") folders.add(entry.url);
  const usual = await Promise.all(
    KINDS.map(async ({ label, folder }) => {
      if (!folder) return undefined;
      const url = new URL(folder, root).href;
      if (known.has(url)) return undefined;
      const app = new URL(`${folder.split("/")[0]}/`, root).href;
      if (!folders.has(app)) return undefined;
      // The root lists only the app's own folder.
      return url === app || (await exists(url)) ? { label, url } : undefined;
    }),
  );
  // The limit is for what the index lists: an app's own folder is always named.
  return [...places.values(), ...usual.filter((place) => place !== undefined)];
}

/** The facts the model needs for one answer. The date changes daily, so it comes last. */
export function conversationInstructions(
  settings: Pick<AgentSettings, "ownerName" | "timeZone" | "storageRoot">,
  hasPlaces: boolean,
  at: Date,
): string {
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: settings.timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(at);
  return [
    `You are the personal agent of ${settings.ownerName ?? "your owner"}. Everything they keep is in their own storage at ${settings.storageRoot}, which you can search and read but not change.`,
    hasPlaces
      ? "The data lists the places where apps keep things. For a question about dates, read the matching folder and the items in it."
      : "No app has saved anything there yet that you know of. Search before you say something is missing.",
    "To remember something for good, the owner starts a message with /remember and approves it. Suggest that when they ask you to remember something.",
    `It is now ${now} (${settings.timeZone}). Give dates and times in that time zone, day before month.`,
  ].join("\n");
}

/** What a host adds for one answer: its own words, and separately what it read in the pod. */
export interface Briefing {
  readonly instructions: string;
  readonly places: readonly Place[];
}
/** Keeps the places for a few minutes; a list that cannot be read never blocks an answer. */
export function createInstructions(
  workspace: PodWorkspace,
  settings: AgentSettings,
  now: () => Date = () => new Date(),
): () => Promise<Briefing> {
  let places: readonly Place[] = [];
  let readAt = Number.NEGATIVE_INFINITY;
  return async () => {
    const at = now();
    if (at.getTime() - readAt >= REFRESH_MS) {
      try {
        places = await appPlaces(workspace, settings.privateTypeIndex);
        readAt = at.getTime();
      } catch {
        // Keep the last list and try again for the next answer.
      }
    }
    return {
      instructions: conversationInstructions(settings, places.length > 0, at),
      places,
    };
  };
}
