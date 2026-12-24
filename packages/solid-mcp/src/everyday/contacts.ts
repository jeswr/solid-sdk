// AUTHORED-BY Claude Opus 5.6
/** Looking people up in the address books the Contacts app uses. */
import {
  addressBookSubject,
  Contact,
  parseAddressBook,
  personSubject,
} from "@jeswr/solid-task-model/contacts";
import { NS } from "@jeswr/suite-vocab";
import { DatasetWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { z } from "zod";
import type { PodPort } from "../pod-port.js";
import { defineTool, type PodTool, READ_HINTS } from "../tool.js";
import { type AppReader, itemId, withAppReader } from "./reader.js";
import { hintField, hintOf, jsonResult, limitField, truncatedField } from "./result.js";
import { block, fold, line, words } from "./text.js";

const BOOK = "contacts/book.ttl";
const FOLDER = "contacts/";

interface Entry {
  url: string;
  name: string;
}
export interface Book {
  url: string;
  /** The document that lists its people by name, and the one that lists its labels. */
  index: string;
  groups: string;
}
/** People saved outside an address book, whatever the document calls them. */
class LooseContacts extends DatasetWrapper {
  get people(): Iterable<Contact> {
    return this.instancesOf(`${NS.VCARD}Individual`, Contact);
  }
}
export const document = (iri: string) => iri.split("#")[0] as string;

/** Names from each book's own index, and the files of contacts saved outside a book. */
export async function readEntries(
  pod: PodPort,
  reader: AppReader,
): Promise<{ books: Book[]; indexed: (Entry & { book: Book })[]; loose: string[] }> {
  const [registered, people, folder] = await Promise.all([
    reader.registrations(`${NS.VCARD}AddressBook`, true),
    reader.registrations(`${NS.VCARD}Individual`, true),
    reader.files(new URL(FOLDER, pod.root).href),
  ]);
  const bookUrls = new Set([
    new URL(BOOK, pod.root).href,
    ...registered.flatMap((entry) => (entry.instance ? [entry.instance] : [])),
  ]);
  const found = await reader.each(
    bookUrls,
    ({ url, dataset }) => {
      const book = parseAddressBook(url, dataset);
      return (
        book && {
          url,
          index: book.nameEmailIndex ?? new URL("people.ttl", url).href,
          groups: book.groupIndex ?? new URL("groups.ttl", url).href,
        }
      );
    },
    { places: true },
  );
  const indexed = new Map<string, Entry & { book: Book }>();
  for (const book of found)
    for (const entries of await reader.each(
      [book.index],
      ({ dataset }) =>
        dataset
          .getSubjects(
            DataFactory.namedNode(`${NS.VCARD}inAddressBook`),
            DataFactory.namedNode(addressBookSubject(book.url)),
            null,
          )
          .flatMap((subject) => {
            const url = subject.termType === "NamedNode" && reader.allowed(document(subject.value));
            return url
              ? [{ url, book, name: line(new Contact(subject, dataset, DataFactory).name) }]
              : [];
          }),
      { places: true },
    ))
      for (const entry of entries) indexed.set(entry.url, entry);
  const skip = new Set([
    ...bookUrls,
    ...found.flatMap((book) => [book.index, new URL("groups.ttl", book.url).href]),
    ...indexed.keys(),
  ]);
  const loose = new Set(folder);
  for (const entry of people) {
    if (entry.instance) loose.add(entry.instance);
    // The book's own people folder is what its index already lists.
    if (
      entry.container &&
      !found.some((book) => entry.container === new URL("people/", book.url).href)
    )
      for (const url of await reader.files(entry.container)) loose.add(url);
  }
  return {
    books: found,
    indexed: [...indexed.values()],
    loose: [...loose].filter((url) => !skip.has(url)),
  };
}

export const contactShape = z.object({
  id: z.string(),
  name: z.string(),
  phones: z.array(z.string()).optional(),
  emails: z.array(z.string()).optional(),
  organization: z.string().optional(),
  birthday: z.string().optional(),
  addresses: z.array(z.string()).optional(),
  notes: z.string().optional(),
});

function list(values: readonly string[] | undefined): string[] | undefined {
  const cleaned = (values ?? [])
    .map((value) => line(value.replace(/^(?:tel|mailto):/i, "")))
    .filter(Boolean)
    .slice(0, 20);
  return cleaned.length ? cleaned : undefined;
}

export function describe(
  pod: PodPort,
  url: string,
  contact: Contact,
): z.output<typeof contactShape> {
  return {
    id: itemId(pod, url),
    name: line(contact.name),
    phones: list(contact.phones),
    emails: list(contact.emails),
    organization: line(contact.organization) || undefined,
    birthday: line(contact.birthday) || undefined,
    addresses: list(
      (contact.addresses ?? []).map((address) =>
        [address.street, address.locality, address.region, address.postalCode, address.country]
          .filter(Boolean)
          .join(", "),
      ),
    ),
    notes: block(contact.note, 500),
  };
}

function matches(contact: Contact, query: readonly string[], digits: string): boolean {
  const text = fold(
    [contact.name, contact.organization, ...(contact.emails ?? []), ...(contact.phones ?? [])].join(
      " ",
    ),
  );
  return (
    query.every((word) => text.includes(word)) ||
    (digits.length >= 5 &&
      (contact.phones ?? []).some((phone) => phone.replace(/\D/g, "").includes(digits)))
  );
}

export function contactTools(pod: PodPort, readOnly: boolean): PodTool[] {
  return [
    defineTool(
      {
        name: "contacts_find",
        aliases: [],
        title: "Find a contact",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          "Look someone up in the person's contacts: phone numbers, email addresses, organisation, postal address and birthday. Search by part of a name (\"Carol\"), or by company, email or phone number. If several people match, ask which one is meant. The pod owner's own details are not here: use profile_get. To save or change someone use contacts_add or contacts_update.",
        inputSchema: z.object({
          query: z.string().trim().min(1).max(200).describe('A name or part of one: "Carol".'),
          limit: limitField(10, 50),
        }),
        outputSchema: z.object({
          contacts: z.array(contactShape),
          truncated: truncatedField,
          hint: hintField,
        }),
        async handler({ query, limit }) {
          const wanted = words(query);
          const digits = /^[\d\s()+.-]+$/.test(query) ? query.replace(/\D/g, "") : "";
          return withAppReader(pod, async (reader) => {
            const { indexed, loose } = await readEntries(pod, reader);
            // The owner's own card carries details that only profile_get may give out.
            const others = (contact: Contact) =>
              contact.webId === undefined || document(contact.webId) !== document(pod.webId);
            type Found = { url: string; contact: Contact };
            const inBook = (urls: Iterable<string>): Promise<Found[]> =>
              reader.each(urls, ({ url, dataset }) => {
                const contact = new Contact(personSubject(url), dataset, DataFactory);
                return contact.isIndividual && others(contact) ? { url, contact } : undefined;
              });
            const outside = async (urls: Iterable<string>): Promise<Found[]> =>
              (
                await reader.each(urls, ({ url, dataset }) =>
                  [...new LooseContacts(dataset, DataFactory).people]
                    .filter((contact) => !contact.inAddressBook && others(contact))
                    .map((contact) => ({ url, contact })),
                )
              ).flat();
            const named = indexed.filter((entry) => {
              const name = fold(entry.name);
              return wanted.every((word) => name.includes(word));
            });
            const people = [
              ...(await inBook(named.slice(0, limit).map((entry) => entry.url))),
              ...(await outside(loose)).filter(({ contact }) => matches(contact, wanted, digits)),
            ];
            let more = Math.max(0, named.length - limit);
            // Only when no name matches is it worth opening every card for its other details.
            if (!people.length)
              people.push(
                ...(await inBook(indexed.map((entry) => entry.url))).filter(({ contact }) =>
                  matches(contact, wanted, digits),
                ),
              );
            reader.requireSomeAccess();
            people.sort((a, b) => (a.contact.name ?? "").localeCompare(b.contact.name ?? "", "en"));
            more += Math.max(0, people.length - limit);
            return jsonResult({
              contacts: people
                .slice(0, limit)
                .map(({ url, contact }) => describe(pod, url, contact)),
              truncated: more > 0 || reader.partial,
              hint: hintOf(
                more > 0 && `${more} more contacts match. Add a surname or company to narrow it.`,
                ...reader.hints(),
                !people.length &&
                  !reader.partial &&
                  "Nobody matches. Try a shorter part of the name, or another spelling.",
              ),
            });
          });
        },
      },
      readOnly,
    ),
  ];
}
