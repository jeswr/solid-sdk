// AUTHORED-BY Claude Opus 5.6
import type { PersonWithoutAccount, SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import { discoverContacts } from "@/apps/contacts/lib/model/discovery";
import type { PodSession } from "@/lib/session/pod-session";

interface Guest extends SharingPerson {
  emails: string[];
}
interface AddressBook {
  /** Those with a WebID, who can be guests. */
  people: readonly Guest[];
  /** The others: they can only be sent a link. */
  withoutAccount: readonly PersonWithoutAccount[];
}
const NOBODY: AddressBook = { people: [], withoutAccount: [] };
const byName = (a: { displayName?: string }, b: { displayName?: string }) =>
  (a.displayName as string).localeCompare(b.displayName as string);
/** The people in this account's address books, by name. */
async function readContacts(session: PodSession): Promise<AddressBook> {
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const { flat, books } = await discoverContacts(
    model,
    new URL("settings/privateTypeIndex.ttl", session.storageUrl).href,
  );
  const inBooks = await Promise.all(
    [...new Set([model.bookUrl, ...books])].map(async (url) => {
      const { data } = await model.loadPeople(await model.loadAddressBook(url));
      return Promise.all(
        data.map(async ({ id }) => ({ id, data: (await model.loadContact(id)).data })),
      );
    }),
  );
  const people = new Map<string, Guest>();
  const withoutAccount: PersonWithoutAccount[] = [];
  // Discovery can list somebody who is in a book too.
  const listed = new Map([...flat, ...inBooks.flat()].map(({ id, data }) => [id, data]));
  for (const contact of listed.values()) {
    const { webId, name: displayName } = contact;
    const emails = (contact.emails ?? []).map((email) => email.replace(/^mailto:/i, ""));
    if (!webId) withoutAccount.push({ displayName, emails });
    else if (webId !== session.webId) people.set(webId, { webId, displayName, emails });
  }
  return { people: [...people.values()].sort(byName), withoutAccount: withoutAccount.sort(byName) };
}
const readings = new WeakMap<typeof globalThis.fetch, Promise<AddressBook>>();
/** Read once per session; a failed reading is tried again by the next thing that needs it. */
function addressBook(session: PodSession): Promise<AddressBook> {
  let reading = readings.get(session.fetch);
  if (!reading) {
    reading = readContacts(session);
    readings.set(session.fetch, reading);
    reading.catch(() => readings.delete(session.fetch));
  }
  return reading;
}
/** The first email address that Contacts has for each of these people, where it has one. */
export async function emailsOf(
  session: PodSession,
  webIds: readonly (string | undefined)[],
): Promise<string[]> {
  const { people } = await addressBook(session).catch(() => NOBODY);
  return people.flatMap(({ webId, emails }) => (webIds.includes(webId) ? emails.slice(0, 1) : []));
}

export interface Contacts extends AddressBook {
  status: "loading" | "ready" | "error";
}
/** Contacts for the guest picker, read once per session when something first needs them. */
export function useContacts(session: PodSession, enabled: boolean): Contacts {
  const [contacts, setContacts] = useState<Contacts>({ ...NOBODY, status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    addressBook(session).then(
      (book) => live && setContacts({ ...book, status: "ready" }),
      () => live && setContacts({ ...NOBODY, status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [session, enabled]);
  return contacts;
}
