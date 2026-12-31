// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  DatasetWrapper,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  OptionalFrom,
  SetFrom,
  TermWrapper,
} from "@rdfjs/wrapper";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import type { ContactsModel } from "./book";
import {
  BOOK_CLASS,
  CONTACT_CLASS,
  ContactsDataset,
  contactData,
  GROUP_CLASS,
  iterateFlatContacts,
} from "./data";
import { replacement, type Snapshot } from "./transport";

const SOLID = "http://www.w3.org/ns/solid/terms#";
/** How many documents discovery asks for at once. */
const READ_AHEAD = 12;
/** A folder of up to this many documents is read at once, without waiting for the book's list. */
const SMALL_FOLDER = 48;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/** Ported from PM's type-index.ts; no profile bootstrapping or SDK API assumptions. */
export class TypeRegistration extends TermWrapper {
  get types(): Set<string> {
    return SetFrom.subjectPredicate(this, RDF_TYPE, NamedNodeAs.string, NamedNodeFrom.string);
  }
  get classes(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SOLID}forClass`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get instances(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SOLID}instance`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get containers(): Set<string> {
    return SetFrom.subjectPredicate(
      this,
      `${SOLID}instanceContainer`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get instance(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instance`, NamedNodeAs.string);
  }
  set instance(value: string | undefined) {
    OptionalAs.object(this, `${SOLID}instance`, value, NamedNodeFrom.string);
  }
  get container(): string | undefined {
    return OptionalFrom.subjectPredicate(this, `${SOLID}instanceContainer`, NamedNodeAs.string);
  }
  set container(value: string | undefined) {
    OptionalAs.object(this, `${SOLID}instanceContainer`, value, NamedNodeFrom.string);
  }
}

export class TypeIndexDataset extends DatasetWrapper {
  get registrations(): Iterable<TypeRegistration> {
    // SolidOS writes forClass and instance without an rdf:type.
    return this.subjectsOf(`${SOLID}forClass`, TypeRegistration);
  }
}

/** Register into an existing, caller-selected index, preserving every other registration. */
export async function registerAddressBook(
  model: ContactsModel,
  indexUrl: string,
  confirmed?: (url: string) => void,
  book = model.bookUrl,
): Promise<void> {
  const bookUrl = model.transport.url(book);
  const snapshot = await model.transport.read(indexUrl, (dataset) => dataset);
  const dataset = new Store([...snapshot.dataset]);
  if (new TypeRegistration(snapshot.url, dataset, DataFactory).types.has(`${SOLID}ListedDocument`))
    throw new Error("Choose a private type index for contacts.");
  const solidOS = bookUrl.endsWith("/index.ttl");
  const registrations = [...new TypeIndexDataset(dataset, DataFactory).registrations];
  const locations = [
    { classIri: BOOK_CLASS, instance: `${bookUrl}#this`, container: undefined },
    {
      classIri: CONTACT_CLASS,
      instance: undefined,
      container: new URL(solidOS ? "Person/" : "people/", bookUrl).href,
    },
    {
      classIri: GROUP_CLASS,
      instance: undefined,
      container: new URL(solidOS ? "Group/" : "groups/", bookUrl).href,
    },
  ];
  for (const [i, location] of locations.entries()) {
    if (
      registrations.some(
        (r) =>
          r.classes.has(location.classIri) &&
          (location.instance !== undefined
            ? r.instances.has(location.instance)
            : r.containers.has(location.container)),
      )
    )
      continue;
    const entry = new TypeRegistration(
      `${snapshot.url}#contacts-${crypto.randomUUID()}-${i}`,
      dataset,
      DataFactory,
    );
    entry.types.add(`${SOLID}TypeRegistration`);
    entry.classes.add(location.classIri);
    entry.instance = location.instance;
    entry.container = location.container;
  }
  if (dataset.size !== snapshot.dataset.size) {
    await model.transport.commit([replacement(snapshot, dataset)], confirmed);
  }
}

/**
 * Bounded discovery from a supplied Type Index: no whole-pod crawl. Reads canonical books
 * and PM flat individuals, including registrations for a flat contacts/ container.
 * Results are hints; the later hooks decide whether to display or migrate the flat contacts.
 */
export async function discoverContacts(
  model: ContactsModel,
  indexUrl: string,
  limit = 200,
  signal = AbortSignal.timeout(10_000),
  /**
   * Called with the document of the first book found, while discovery goes on. Answers with the
   * addresses of the people that book lists: whoever opened it reads those, so discovery doesn't.
   */
  onBook?: (document: Snapshot<unknown>) => Promise<readonly string[]> | undefined,
  onTitle?: (url: string, title: string) => void,
) {
  if (!Number.isInteger(limit) || limit < 1)
    throw new TypeError("A positive discovery limit is required.");
  signal.throwIfAborted();
  const index = await model.transport.read(
    indexUrl,
    (dataset) => new TypeIndexDataset(dataset, DataFactory),
    signal,
  );
  const sources = new Set<string>();
  const books = new Set<string>();
  const flat = new Map<
    string,
    Awaited<ReturnType<ContactsModel["loadFlatContacts"]>>["data"][number]
  >();
  let remaining = limit;
  let incomplete = false;
  let listing: Promise<readonly string[]> | undefined;
  const started = new Map<string, ReturnType<typeof load>>();
  const load = (target: string) => model.transport.read(target, (dataset) => dataset, signal);
  /**
   * Send the next few requests together. The loops below still take the answers one by one and in
   * order, so the limit, the first failure and the results are those of reading one at a time.
   */
  const ahead = (urls: readonly string[]) => {
    for (const url of urls.slice(0, Math.min(remaining, limit - books.size - flat.size))) {
      try {
        const target = model.transport.url(url);
        if (sources.has(target) || started.has(target)) continue;
        const loading = load(target);
        loading.catch(() => {});
        started.set(target, loading);
      } catch {
        // An address outside the pod is refused when its turn comes.
      }
    }
  };
  const read = async (url: string) => {
    signal.throwIfAborted();
    const target = model.transport.url(url);
    if (sources.has(target)) return undefined;
    if (remaining === 0) {
      incomplete = true;
      return undefined;
    }
    remaining--;
    sources.add(target);
    try {
      return await (started.get(target) ?? load(target));
    } catch (error) {
      // Stale/deleted registrations are expected. Unreadable resources are never writable empties.
      if (error instanceof RdfFetchError && error.status === 404) return undefined;
      throw error;
    }
  };
  const full = () => books.size + flat.size >= limit;
  const collect = async (url: string) => {
    const snapshot = await read(url);
    if (!snapshot) return;
    for (const book of new ContactsDataset(snapshot.dataset, DataFactory).books) {
      signal.throwIfAborted();
      if (books.has(book.id)) continue;
      if (full()) {
        incomplete = true;
        return;
      }
      if (!books.size) listing = onBook?.(snapshot);
      books.add(book.id);
      onTitle?.(model.transport.url(book.id), book.title || new URL(".", book.id).pathname);
    }
    for (const contact of iterateFlatContacts(snapshot.dataset)) {
      signal.throwIfAborted();
      if (flat.has(contact.id)) continue;
      if (full()) {
        incomplete = true;
        return;
      }
      flat.set(contact.id, { id: contact.id, data: contactData(contact) });
    }
  };
  const listed = [...index.data.registrations];
  const forBooks = listed.filter(({ classes }) => classes.has(BOOK_CLASS));
  // Address books first: a folder of many contacts must not use up the limit before they are found.
  const registrations = [
    ...forBooks,
    ...listed.filter(({ classes }) => classes.has(CONTACT_CLASS) && !classes.has(BOOK_CLASS)),
  ].flatMap((entry) => [
    ...[...entry.instances].map((url) => ({ url, folder: false, books: false })),
    ...[...entry.containers].map((url) => ({
      url,
      folder: true,
      books: entry.classes.has(BOOK_CLASS),
    })),
  ]);
  for (const [position, registration] of registrations.entries()) {
    if (position % READ_AHEAD === 0)
      ahead(registrations.slice(position, position + READ_AHEAD).map(({ url }) => url));
    signal.throwIfAborted();
    if (full()) {
      incomplete = true;
      break;
    }
    if (!registration.folder) await collect(registration.url);
    else {
      const folder = await read(registration.url);
      if (!folder) continue;
      const container = new Container(folder.url, folder.dataset, DataFactory);
      const members = [...container.contains].map(({ value }) => value);
      let children = members.filter((url) => !url.endsWith("/"));
      // A registration may point at a book folder or at a collection of book folders.
      // Probe only the two known names at one level. Never walk Person/ or Group/.
      if (registration.books) {
        const files = ["index.ttl", "book.ttl"];
        if (!files.some((file) => children.includes(folder.url + file))) {
          for (const url of members)
            if (url.endsWith("/")) children.push(...files.map((file) => url + file));
        }
      }
      if (children.length > Math.min(remaining, SMALL_FOLDER)) {
        // A large book must not use up the limit, which would hide contacts kept elsewhere.
        const known = new Set((await listing)?.map((id) => id.replace(/#.*$/, "")));
        children = children.filter((url) => !known.has(url));
      }
      for (const [position, child] of children.entries()) {
        if (position % READ_AHEAD === 0) ahead(children.slice(position, position + READ_AHEAD));
        signal.throwIfAborted();
        if (full() || remaining === 0) {
          incomplete = true;
          break;
        }
        await collect(child);
      }
    }
  }
  return { books: [...books], flat: [...flat.values()], incomplete };
}
