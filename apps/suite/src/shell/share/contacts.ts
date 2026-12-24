// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { mapConcurrent } from "@/lib/parallel";

/** Where contacts are read from: one signed-in account's pod. */
export interface ContactsSource {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
}
export interface SharingContacts {
  /** Contacts with an account address: they can be shared with by name. */
  people: SharingPerson[];
  /** Names of contacts without one, so the picker can say why they aren't offered. */
  unaddressed: string[];
}

/**
 * The people in the account's address books. Rejects only when nothing could be read: one broken
 * card or book never hides the rest. The Contacts model loads on demand, not with the shell.
 */
export async function loadSharingContacts(source: ContactsSource): Promise<SharingContacts> {
  const [{ ContactsModel }, { discoverContacts }] = await Promise.all([
    import("@/apps/contacts/lib/model/book"),
    import("@/apps/contacts/lib/model/discovery"),
  ]);
  const model = new ContactsModel(source.fetch, source.storageUrl);
  const failures: unknown[] = [];
  const settle = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      failures.push(error);
      return undefined;
    }
  };
  const found = await settle(() =>
    discoverContacts(model, new URL("settings/privateTypeIndex.ttl", source.storageUrl).href),
  );
  const cards = (found?.flat ?? []).map((item) => item.data);
  const books = [...new Set([model.bookUrl, ...(found?.books ?? [])])];
  let read = !!found;
  const entries = (
    await mapConcurrent(books, async (url) => {
      const index = await settle(async () => model.loadPeople(await model.loadAddressBook(url)));
      read ||= !!index;
      return index?.data ?? [];
    })
  ).flat();
  cards.push(
    ...(
      await mapConcurrent(entries, (entry) =>
        settle(async () => (await model.loadContact(entry.id)).data),
      )
    ).filter((card) => card !== undefined),
  );
  if (!read) throw failures[0];
  const people = new Map<string, SharingPerson>();
  const unaddressed = new Set<string>();
  for (const { webId, name } of cards)
    if (webId) people.set(webId, { webId, displayName: name });
    else if (name) unaddressed.add(name);
  // Someone listed twice, once with an address, can be shared with.
  for (const { displayName } of people.values()) unaddressed.delete(displayName as string);
  return { people: [...people.values()], unaddressed: [...unaddressed] };
}
