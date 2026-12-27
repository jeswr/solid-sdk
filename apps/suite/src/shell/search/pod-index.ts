// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * What suite search knows about one pod: the titles and text of its items and the names of its
 * files, kept in memory for one account and dropped with it. It sends no requests itself.
 */
import { displayNameOf, type Entry } from "@jeswr/storage-client";
import { suiteApps } from "@jeswr/suite-ui";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory } from "n3";
import { inLeftOutApp } from "../../lib/left-out-apps";
import { type PreparedDocument, SearchIndex } from "../../lib/search";
import type { BookingWords } from "./bookings";
import type { PodResult } from "./pod-results";

export const rdfContentType =
  /^(?:text\/turtle|application\/(?:ld\+json|n-triples|n-quads|trig|rdf\+xml))(?:;|$)/iu;

const SCHEMAS = [NS.SCHEMA, NS.SCHEMA.replace("https:", "http:")];
/** The predicates that name an item, best first. */
const LABELS = [
  `${NS.DCT}title`,
  ...SCHEMAS.flatMap((schema) => [`${schema}name`, `${schema}headline`]),
  `${NS.VCARD}fn`,
  `${NS.FOAF}name`,
  `${NS.SCHEDULING}summary`,
  `${NS.CAL}summary`,
  `${NS.SKOS}prefLabel`,
  `${NS.SIOC}name`,
  `${NS.AS}name`,
  `${NS.RDFS}label`,
  `${NS.WF}description`,
];
const MODIFIED = new Set([
  `${NS.DCT}modified`,
  ...SCHEMAS.map((schema) => `${schema}dateModified`),
]);
const DUE = `${NS.WF}dateDue`;
/** From a record about something, such as a book on the Media shelf, to what it is about. */
const ABOUT = `${NS.CORE}about`;
const TEXT_TYPES = new Set([`${NS.XSD}string`, `${NS.RDF}langString`]);
/** Text searched per item: some 400 pages. Only a passage is read again to show a match. */
export const MAX_BODY = 1_000_000;
const MAX_TITLE = 500;
const BODY = `${NS.POD_DOCS}body`;
/** An earlier version: it repeats the title and the text, with words since taken out. */
const REVISION = /#rev-\d+$/u;
/** Named items taken from a document that has no main one, such as a list of categories. */
const MAX_ITEMS = 100;

/**
 * Folders that hold an app's working data rather than something a person would look for: they are
 * neither read nor listed, which also leaves the requests for the rest. Groups are kept in files
 * too, but only Settings can show one.
 */
const WORKING_DATA = [
  /(?:^|\/)\./u,
  /\.(?:acl|acr|meta)$/u,
  // Where Drive shows a document in a folder. The document itself is found by its title.
  /\.shortcut\.ttl$/u,
  /^(?:agent|apps|groups|inbox|integrations|profile|settings)\//u,
  /^private\/pkg\//u,
  /^chat\/rooms\/[^/]+\/members\//u,
  /^(?:pod-)?docs\/[^/]+\//u,
  // Written by whoever answers a form, who chooses every word and type in it.
  /^forms\/[^/]+-answers\//u,
  // The same goes for replies to an invitation: each is named after its guest.
  /^events\/[^/]+\/rsvps\//u,
  /^mail\/[^/]+\/(?:folders|messages)\//u,
  /^money\/(?:budgets|statements|transactions)\//u,
  // Copies made for the people a playlist is shared with; the playlist itself is found.
  /^music\/shared\//u,
  /^photos\/(?:originals|thumbs)\//u,
  /^places\/(?:journeys|visits)\//u,
  /^(?:pod-)?sheets\/[^/]+\/(?:collab|sheets|versions)\//u,
  /^tasks\/projects\/[^/]+\/comments\//u,
  // Signed JSON-LD whose vocabulary is on the web, which the suite does not load to read it.
  /^wallet\/credentials\//u,
];
/** Bookings kept in Trips. Those in mail say what the sender chose, so they are left as they are. */
const BOOKING = /^trips\/reservations\/[^/]+$/u;
/** The two documents of a spreadsheet: its name and dates, and its cells. */
const WORKBOOK = /^((?:pod-)?sheets\/[^/]+\/)(?:index\.ttl|workbook\.json)$/u;
/** In these apps' folders people browse real files; in the others the names are the app's own. */
const FILE_APPS = new Set<string>(["drive", "music", "photos"]);
/** Written when mail is imported, so the file's own date says nothing about the message. */
const MAIL = /^mail\//u;
const APP_FOLDERS = new Set<string>(suiteApps.map((app) => app.slug));

interface Item {
  title: string;
  types: readonly string[];
  modified?: Date;
  due?: Date;
  body: string;
}
interface IndexedItem extends Item {
  document: string;
  contentType: string | null;
}

/** How editors write the characters that mean something in HTML. */
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " ",
  "#39": "'",
};

/** Words, rather than a code, an address or a colour such as `oklch(0.5 0.11 250)`. */
const isText = (value: string) => /[\s@]/u.test(value) && !/^\w+\([^()]*\)$/u.test(value);
/** Editors store rich text as HTML and mentions as links; only the words are searched and shown. */
const plainText = (value: string) =>
  value
    .replace(/@\[([^\][]*)\]\([^()]*\)/gu, "$1")
    // Formatting inside a word doesn't end it.
    .replace(/<\/?(?:a|b|code|del|em|i|ins|mark|s|span|strong|sub|sup|u)(?:\s[^>]*)?>/gu, "")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/gu, (_, name: string) => ENTITIES[name] as string)
    .replace(/\s+/gu, " ")
    .trim();

/** The items a document describes: its main one, or each named one when it has no main one. */
export function describeDocument(url: string, dataset: DatasetCore): Map<string, Item> {
  const subjects = new Map<string, { item: Item; rank: number }>();
  const texts = new Set<string>();
  for (const { subject, predicate, object } of dataset) {
    const literal = object.termType === "Literal" ? object : undefined;
    if (REVISION.test(subject.value)) continue;
    // The name of a part, such as a slide's title, counts even when it is a single word.
    if (
      literal &&
      TEXT_TYPES.has(literal.datatype.value) &&
      (isText(literal.value) || predicate.value === BODY || LABELS.includes(predicate.value))
    )
      texts.add(plainText(literal.value));
    if (subject.termType !== "NamedNode" || subject.value.split("#")[0] !== url) continue;
    const known = subjects.get(subject.value) ?? {
      item: { title: "", types: [], body: "" },
      rank: LABELS.length,
    };
    subjects.set(subject.value, known);
    const rank = LABELS.indexOf(predicate.value);
    if (literal && rank >= 0 && rank < known.rank && literal.value.trim()) {
      known.rank = rank;
      known.item.title = literal.value.trim().slice(0, MAX_TITLE);
    } else if (literal && MODIFIED.has(predicate.value)) {
      const modified = new Date(literal.value);
      if (Number.isFinite(modified.getTime())) known.item.modified = modified;
    } else if (literal && predicate.value === DUE) {
      const due = new Date(literal.value);
      if (Number.isFinite(due.getTime())) known.item.due = due;
    } else if (predicate.value === `${NS.RDF}type` && object.termType === "NamedNode")
      known.item.types = [...known.item.types, object.value];
  }
  // The name is the book's; the record, which is what opens, has none of its own.
  for (const { subject, object } of dataset.match(null, DataFactory.namedNode(ABOUT))) {
    const record = subjects.get(subject.value)?.item;
    if (record && !record.title) record.title = subjects.get(object.value)?.item.title ?? "";
  }
  const main = [`${url}#it`, `${url}#this`, url].filter((iri) => subjects.has(iri));
  const named = (iri: string) => !!subjects.get(iri)?.item.title;
  const chosen = main.find(named);
  const ids = chosen
    ? [chosen]
    : main.some((iri) => iri !== url)
      ? []
      : [...subjects.keys()].filter(named).slice(0, MAX_ITEMS);
  return new Map(
    ids.flatMap((iri) => {
      const { item } = subjects.get(iri) as { item: Item };
      if (item.types.includes(`${NS.VCARD}AddressBook`)) return [];
      const body = chosen
        ? [...texts].filter((text) => text && text !== item.title).join(" · ")
        : "";
      return [[iri, { ...item, body }] as const];
    }),
  );
}

const searchable = (id: string, { title, body }: Item) => ({
  id,
  title: title.toWellFormed(),
  body: body.toWellFormed(),
});
/** Let the page answer to a key or a click when reading has taken longer than a frame. */
let since = 0;
async function breathe(): Promise<void> {
  if (performance.now() - since < 16) return;
  await new Promise((resolve) => setTimeout(resolve));
  since = performance.now();
}

export class PodIndex {
  /** Reads a booking, once the code for it has loaded. */
  readBooking: ((url: string, dataset: DatasetCore) => BookingWords | undefined) | undefined;
  readonly #root: string;
  readonly #text = new SearchIndex();
  readonly #items = new Map<string, IndexedItem>();
  readonly #meetings = new Map<string, { through: number; refresh: () => number }>();
  /**
   * Each document or folder with an entry: what it put in the index and when it had changed. One
   * without a date still has to be read.
   */
  readonly #documents = new Map<
    string,
    { ids: string[]; modified: number | undefined; cut?: boolean }
  >();
  readonly #children = new Map<string, Set<string>>();

  constructor(root: string) {
    this.#root = root;
  }

  /** Whether search leaves this address alone; see `WORKING_DATA`. */
  skips(url: string): boolean {
    const path = url.startsWith(this.#root) ? url.slice(this.#root.length) : "";
    return !path || inLeftOutApp(path) || WORKING_DATA.some((rule) => rule.test(path));
  }

  /** For either document of a spreadsheet, the addresses of both. */
  workbook(url: string): { index: string; cells: string } | undefined {
    const folder = url.startsWith(this.#root) && WORKBOOK.exec(url.slice(this.#root.length))?.[1];
    if (!folder) return undefined;
    const container = this.#root + folder;
    return { index: `${container}index.ttl`, cells: `${container}workbook.json` };
  }

  /** The same version is in the index already, so it need not be read again. */
  isCurrent({ url, modified }: Entry): boolean {
    const known = this.#documents.get(url)?.modified;
    return known !== undefined && known === modified?.getTime();
  }

  /** A folder's listing. A complete one also drops what is no longer in the folder. */
  list(container: string, entries: readonly Entry[], complete: boolean): void {
    const present = new Set(entries.map(({ url }) => url));
    if (complete)
      for (const url of [...(this.#children.get(container) ?? [])])
        if (!present.has(url)) this.remove(url);
    for (const entry of entries) {
      this.#child(container, entry.url);
      // A document is listed by what it describes, and by its name only when that is unknown.
      if (this.isCurrent(entry)) continue;
      if (entry.kind === "container") this.name(entry);
      else if (entry.contentType === null) this.unread(entry);
      else if (!rdfContentType.test(entry.contentType)) this.name(entry);
    }
  }

  /** Something that could not be read: keep what was known, or its name, until it can be. */
  unread(entry: Entry): void {
    if (!this.#documents.has(entry.url)) this.name(entry);
    const known = this.#documents.get(entry.url);
    if (known) known.modified = undefined;
  }

  /** List an entry by its file name. */
  name(entry: Entry): void {
    const [folder = "", below] = entry.url.slice(this.#root.length).split("/");
    const own = APP_FOLDERS.has(folder) && (!FILE_APPS.has(folder) || !below);
    this.#set(
      entry,
      own
        ? new Map()
        : new Map([
            [
              entry.url,
              {
                title: displayNameOf(entry),
                types: entry.kind === "container" ? [`${NS.LDP}Container`] : [],
                body: "",
              },
            ],
          ]),
    );
  }

  /**
   * `text` is what the item says in a file of its own, such as the cells of a spreadsheet. Long
   * texts are taken a piece at a time, so the page stays usable; nothing changes in the index until
   * all of it is ready.
   */
  async describe(
    entry: Entry,
    dataset: DatasetCore,
    text = "",
    signal?: AbortSignal,
  ): Promise<void> {
    const items = describeDocument(entry.url, dataset);
    let booking: BookingWords | undefined;
    if (BOOKING.test(entry.url.slice(this.#root.length))) {
      // Loading the airport directory before the first document can cost the entire search
      // budget. Only a booking needs it. Its name is still searchable if the chunk is offline.
      this.readBooking ??= await import("./bookings").then(
        ({ readBooking }) => readBooking,
        () => undefined,
      );
      signal?.throwIfAborted();
      booking = this.readBooking?.(entry.url, dataset);
    }
    if (booking) {
      const [iri = `${entry.url}#it`, item] = [...items][0] ?? [];
      const body = [item?.body, ...booking.words].filter(Boolean).join(" · ").slice(0, MAX_BODY);
      items.set(iri, { types: [], ...item, title: booking.title, body });
    }
    if (!items.size) {
      this.name(entry);
      return;
    }
    let whole = true;
    let meeting: { id: string; through: number; refresh: () => number } | undefined;
    const prepared: PreparedDocument[] = [];
    for (const [id, item] of items) {
      const body = [item.body, text].filter(Boolean).join(" · ");
      whole &&= body.length <= MAX_BODY;
      item.body = body.slice(0, MAX_BODY);
      if (
        item.types.includes(`${NS.SCHEMA}Event`) &&
        entry.url.startsWith(`${this.#root}events/`)
      ) {
        const { invitationData, meetingWords } = await import("../../apps/events/lib/agenda");
        const event = invitationData(id, dataset);
        if (event) {
          const original = item.body;
          const date = () => {
            const { text, through } = meetingWords(event);
            item.body = [text, original].filter(Boolean).join(" · ").slice(0, MAX_BODY);
            return through;
          };
          meeting = {
            id,
            through: date(),
            refresh: () => {
              const through = date();
              this.#text.update(searchable(id, item));
              return through;
            },
          };
        }
      }
      prepared.push(await SearchIndex.prepare(searchable(id, item), breathe));
      signal?.throwIfAborted();
    }
    this.#set(entry, items, prepared);
    if (meeting && Number.isFinite(meeting.through)) this.#meetings.set(meeting.id, meeting);
    (this.#documents.get(entry.url) as { cut?: boolean }).cut = !whole;
  }

  /** Whether a document has more text than is searched, however long ago it was read. */
  get cut(): boolean {
    return [...this.#documents.values()].some((document) => document.cut);
  }

  /** Forget a document, or a folder with everything in it. */
  remove(url: string): void {
    for (const child of this.#children.get(url) ?? []) this.remove(child);
    this.#children.delete(url);
    this.#clear(url);
    this.#documents.delete(url);
    this.#children.get(containerOf(url))?.delete(url);
  }

  /** Note where a document is, so that it goes when its folder does. */
  add(url: string): void {
    this.#child(containerOf(url), url);
  }

  search(query: string): PodResult[] {
    for (const [id, meeting] of this.#meetings) {
      if (meeting.through >= Date.now()) continue;
      meeting.through = meeting.refresh();
      if (!Number.isFinite(meeting.through)) this.#meetings.delete(id);
    }
    return this.#text.search(query.toWellFormed()).map(({ document: { id, body }, snippet }) => {
      const item = this.#items.get(id) as IndexedItem;
      return {
        url: id,
        title: item.title,
        parent: containerOf(item.document),
        types: item.types,
        ...(item.modified ? { modified: item.modified } : {}),
        ...(item.due ? { due: item.due } : {}),
        ...(item.contentType ? { contentType: item.contentType } : {}),
        ...(body ? { snippet: `${snippet.start ? "…" : ""}${snippet.text.trim()}` } : {}),
      };
    });
  }

  #child(container: string, url: string): void {
    const children = this.#children.get(container) ?? new Set();
    this.#children.set(container, children.add(url));
  }

  #clear(url: string): void {
    for (const id of this.#documents.get(url)?.ids ?? []) {
      this.#text.remove(id);
      this.#items.delete(id);
      this.#meetings.delete(id);
    }
  }

  #set(entry: Entry, items: Map<string, Item>, prepared?: readonly PreparedDocument[]): void {
    this.#clear(entry.url);
    this.#documents.set(entry.url, {
      ids: [...items.keys()],
      modified: entry.modified?.getTime(),
    });
    if (prepared) for (const document of prepared) this.#text.addPrepared(document);
    else for (const [id, item] of items) this.#text.add(searchable(id, item));
    for (const [id, item] of items) {
      const file = MAIL.test(entry.url.slice(this.#root.length)) ? null : entry.modified;
      const modified = item.modified ?? file;
      this.#items.set(id, {
        ...item,
        // The index keeps the text.
        body: "",
        document: entry.url,
        contentType: entry.contentType,
        ...(modified ? { modified } : {}),
      });
    }
  }
}

/** The folder that holds an address. */
export function containerOf(url: string): string {
  return url.slice(0, url.replace(/\/$/u, "").lastIndexOf("/") + 1);
}
