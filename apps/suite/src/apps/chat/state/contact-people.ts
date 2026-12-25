// AUTHORED-BY Claude Opus 5.6
import type { PersonWithoutAccount, SharingPerson } from "@jeswr/suite-ui";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import type { IndexEntry } from "@/apps/contacts/lib/model/data";
import { mapConcurrent } from "@/lib/parallel";
import type { ChatClient } from "../lib/client";

/** Contacts offered in the people picker: each one is a request of its own. */
export const MAX_PICKER_CONTACTS = 200;

/** Contacts of the same name read to find a person. */
const MAX_NAMESAKES = 20;

/** One read per account and visit; a failed read is tried again the next time it is needed. */
function cached<T>(load: (client: ChatClient) => Promise<T>) {
  const kept = new WeakMap<ChatClient, Promise<T>>();
  return (client: ChatClient): Promise<T> => {
    let value = kept.get(client);
    if (!value) {
      value = load(client);
      kept.set(client, value);
      value.catch(() => kept.delete(client));
    }
    return value;
  };
}
const contactNames = new WeakMap<ChatClient, Map<string, string | undefined>>();
const model = (client: ChatClient) => new ContactsModel(client.fetch, client.storageUrl);
/** The names in the account's address book: two requests, whatever its size. */
export const loadNames = cached(async (client): Promise<readonly IndexEntry[]> => {
  const book = model(client);
  return (await book.loadPeople(await book.loadAddressBook())).data;
});
export interface ContactPeople {
  /** Those Chat can start a conversation with: they have a Solid account. */
  people: readonly SharingPerson[];
  /** The others, so that looking for one of them says why they can't be added. */
  withoutAccount: readonly PersonWithoutAccount[];
}
const byName = (a: { displayName?: string }, b: { displayName?: string }) =>
  (a.displayName as string).localeCompare(b.displayName as string);
export const loadPeople = cached(async (client): Promise<ContactPeople> => {
  const book = model(client);
  const found = await mapConcurrent(
    (await loadNames(client)).slice(0, MAX_PICKER_CONTACTS),
    async (entry): Promise<(PersonWithoutAccount & { webId?: string }) | undefined> => {
      try {
        const { data } = await book.loadContact(entry.id);
        if (data.webId === client.webId) return undefined;
        return {
          ...(data.webId ? { webId: data.webId } : {}),
          displayName: data.name,
          emails: (data.emails ?? []).map((email) => email.replace(/^mailto:/i, "")),
        };
      } catch {
        // One unreadable contact must not empty the list.
        return undefined;
      }
    },
    6,
  );
  const people = found.filter(
    (person): person is SharingPerson & PersonWithoutAccount => !!person?.webId,
  );
  const withoutAccount = found.filter(
    (person): person is PersonWithoutAccount => !!person && !person.webId,
  );
  contactNames.set(client, new Map(people.map((person) => [person.webId, person.displayName])));
  return {
    people: [...new Map(people.map((person) => [person.webId, person])).values()].sort(byName),
    withoutAccount: withoutAccount.sort(byName),
  };
});
/** The name Contacts has for an account already offered by a picker, without any request. */
export const contactName = (client: ChatClient, webId: string): string | undefined =>
  contactNames.get(client)?.get(webId);
/**
 * What Contacts calls somebody, looked for among those who go by `name`: a name alone says
 * nothing about who it is, so only an entry with their WebID counts.
 */
export async function findContact(
  client: ChatClient,
  webId: string,
  name: string,
): Promise<string | undefined> {
  const offered = contactName(client, webId);
  if (offered) return offered;
  const wanted = name.trim().toLowerCase();
  const namesakes = (await loadNames(client)).filter(
    (entry) => entry.name.trim().toLowerCase() === wanted,
  );
  const book = model(client);
  const found = await mapConcurrent(
    namesakes.slice(0, MAX_NAMESAKES),
    // One unreadable contact must not hide the others.
    (entry) => book.loadContact(entry.id).catch(() => undefined),
    6,
  );
  return found.find((contact) => contact?.data.webId === webId)?.data.name;
}
/** Whether somebody is one of those contacts; the address book is read once, when first asked. */
export const isContact = async (client: ChatClient, webId: string): Promise<boolean> =>
  (await loadPeople(client)).people.some((person) => person.webId === webId);
