// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import type { IndexEntry } from "@/apps/contacts/lib/model/data";
import { mapConcurrent } from "@/lib/parallel";
import type { ChatClient } from "../lib/client";
import { useChat } from "./chat-context";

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
const loadNames = cached(async (client): Promise<readonly IndexEntry[]> => {
  const book = model(client);
  return (await book.loadPeople(await book.loadAddressBook())).data;
});
/** The contacts Chat can start a conversation with: those with a Solid account. */
const loadPeople = cached(async (client): Promise<SharingPerson[]> => {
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

/**
 * The people a typed name or email could mean. The picker also matches addresses, where "car"
 * finds everyone whose address ends in `/card#me`, so only something address-like reaches it whole.
 */
export function matchingPeople(people: readonly SharingPerson[], query: string) {
  const wanted = query.trim().toLowerCase();
  if (/[/:]/.test(wanted)) return people;
  return people.filter((person) =>
    [person.displayName, ...(person.emails ?? [])].some((text) =>
      text?.toLowerCase().includes(wanted),
    ),
  );
}
/** People from Contacts for the pickers; empty while loading and when they can't be read. */
export function useContactPeople(): readonly SharingPerson[] {
  const { client } = useChat();
  const [state, setState] = useState<{ client: ChatClient; people: SharingPerson[] }>();
  useEffect(() => {
    let live = true;
    void loadPeople(client).then(
      (people) => live && setState({ client, people }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client]);
  return state?.client === client ? state.people : [];
}

/**
 * Whether the address book lists someone by this name, looked up once `open`; undefined until
 * it is known. An address book that can't be read counts as not listing them.
 */
export function useInContacts(name: string, open: boolean): boolean | undefined {
  const { client } = useChat();
  const [known, setKnown] = useState<{ name: string; listed: boolean }>();
  useEffect(() => {
    if (!open) return;
    let live = true;
    const wanted = name.trim().toLowerCase();
    void loadNames(client)
      .then(
        (entries) => entries.some((entry) => entry.name.trim().toLowerCase() === wanted),
        () => false,
      )
      .then((listed) => live && setKnown({ name, listed }));
    return () => {
      live = false;
    };
  }, [client, name, open]);
  return known?.name === name ? known.listed : undefined;
}
