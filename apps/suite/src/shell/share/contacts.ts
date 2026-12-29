// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/types";

/** Someone in the address book. Without an account ID nothing can be shared with them. */
export type KnownPerson = Omit<SharingPerson, "webId"> & { webId?: string };

/**
 * The people in the signed-in person's address books, in batches as they are read. Like the
 * Contacts app, it finds the books through the private type index. A card or book that
 * can't be read throws once every other one has been offered.
 */
export async function* readContacts(
  session: Pick<PodSession, "fetch" | "storageUrl" | "webId">,
): AsyncGenerator<KnownPerson[]> {
  const [{ ContactsModel }, { discoverContacts }, { optionalDocument, pointer }] =
    await Promise.all([
      import("@/apps/contacts/lib/model/book"),
      import("@/apps/contacts/lib/model/discovery"),
      import("@/apps/contacts/state/recovery"),
    ]);
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const read = (url: string) => model.transport.read(url, (dataset) => dataset);
  type Data = Awaited<ReturnType<typeof model.loadContact>>["data"];
  const known = (contacts: readonly Data[]) =>
    contacts
      .filter(({ webId }) => webId !== session.webId)
      .map(({ name, webId, emails }) => ({
        displayName: name,
        ...(webId ? { webId } : {}),
        ...(emails ? { emails: emails.map((email) => email.replace(/^mailto:/i, "")) } : {}),
      }));
  const people = async (url: string) => {
    const book = await optionalDocument(() => model.loadAddressBook(url));
    if (!book) return [];
    const index = await model.loadPeople(book);
    const contacts = await mapConcurrent(
      index.data,
      ({ id }) =>
        // An index can still point to a deleted card. A temporary failure,
        // however, means a namesake could be missing from the results.
        optionalDocument(() => model.loadContact(id))
          .then((card) => card?.data)
          .catch((cause: unknown) => {
            failure = { cause };
            return undefined;
          }),
      12,
    );
    return known(contacts.filter((contact) => contact !== undefined));
  };
  const discover = async () => {
    const linked = async (predicate: string, from: string) => {
      const document = await optionalDocument(() => read(from));
      return document && pointer(document, session.webId, predicate);
    };
    const preferences = await linked(
      "http://www.w3.org/ns/pim/space#preferencesFile",
      session.webId,
    ).catch(() => undefined);
    const index = await linked(
      "http://www.w3.org/ns/solid/terms#privateTypeIndex",
      preferences ?? session.webId,
    ).catch(() => undefined);
    return optionalDocument(() =>
      discoverContacts(model, index ?? model.transport.url("settings/privateTypeIndex.ttl")),
    );
  };
  // Discovery can be slow, so the usual address book is read and offered meanwhile.
  const discovery = Promise.allSettled([discover()]);
  let failure: { cause: unknown } | undefined;
  const attempt = async (url: string) => {
    try {
      return await people(url);
    } catch (cause) {
      failure = { cause };
      return [];
    }
  };
  yield await attempt(model.bookUrl);
  const [found] = await discovery;
  if (found.status === "rejected") failure = { cause: found.reason };
  else if (found.value) {
    yield known(found.value.flat.map(({ data }) => data));
    const others = new Set(found.value.books.map((url) => model.transport.url(url)));
    others.delete(model.bookUrl);
    for (const url of others) yield await attempt(url);
  }
  if (failure) throw failure.cause;
}

export interface SharingContacts {
  /** A book couldn't be read. Don't assume a matching name is unique. */
  incomplete?: boolean;
  /** Contacts with an account address: they can be shared with by name. */
  people: SharingPerson[];
  /** Names of contacts without one, so the picker can say why they aren't offered. */
  unaddressed: string[];
}

/**
 * Everyone `readContacts` finds, as one list. Rejects only when nobody was found: one broken card
 * or book never hides the rest.
 */
export async function loadSharingContacts(
  session: Parameters<typeof readContacts>[0],
): Promise<SharingContacts> {
  const people = new Map<string, SharingPerson>();
  const unaddressed = new Set<string>();
  let incomplete = false;
  try {
    for await (const batch of readContacts(session))
      for (const { webId, ...person } of batch)
        if (webId) people.set(webId, { ...person, webId });
        else if (person.displayName) unaddressed.add(person.displayName);
  } catch (error) {
    if (!people.size && !unaddressed.size) throw error;
    incomplete = true;
  }
  // Someone listed twice, once with an address, can be shared with.
  for (const { displayName } of people.values()) unaddressed.delete(displayName as string);
  return { people: [...people.values()], unaddressed: [...unaddressed], incomplete };
}
