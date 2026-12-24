// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import type { IndexEntry } from "@/apps/contacts/lib/model/data";
import { mapConcurrent } from "@/lib/parallel";
import type { ChatClient } from "../lib/client";

/** Contacts offered in the people picker: each one is a request of its own. */
export const MAX_PICKER_CONTACTS = 200;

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
/** The contacts Chat can start a conversation with: those with a Solid account. */
export const loadPeople = cached(async (client): Promise<SharingPerson[]> => {
  const book = model(client);
  const found = await mapConcurrent(
    (await loadNames(client)).slice(0, MAX_PICKER_CONTACTS),
    async (entry): Promise<SharingPerson | undefined> => {
      try {
        const { data } = await book.loadContact(entry.id);
        if (!data.webId || data.webId === client.webId) return undefined;
        return {
          webId: data.webId,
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
  const people = found.filter((person): person is SharingPerson => person !== undefined);
  contactNames.set(client, new Map(people.map((person) => [person.webId, person.displayName])));
  return [...new Map(people.map((person) => [person.webId, person])).values()].sort((a, b) =>
    (a.displayName as string).localeCompare(b.displayName as string),
  );
});
/** The name Contacts has for an account already offered by a picker, without any request. */
export const contactName = (client: ChatClient, webId: string): string | undefined =>
  contactNames.get(client)?.get(webId);
/** Whether somebody is one of those contacts; the address book is read once, when first asked. */
export const isContact = async (client: ChatClient, webId: string): Promise<boolean> =>
  (await loadPeople(client)).some((person) => person.webId === webId);
