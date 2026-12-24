// AUTHORED-BY Claude Opus 5.6
import type { SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model/book";
import { discoverContacts } from "@/apps/contacts/lib/model/discovery";
import type { PodSession } from "@/lib/session/pod-session";

/** The people in this account's address books who have a WebID, by name. */
async function readContacts(session: PodSession): Promise<SharingPerson[]> {
  const model = new ContactsModel(session.fetch, session.storageUrl);
  const { flat, books } = await discoverContacts(
    model,
    new URL("settings/privateTypeIndex.ttl", session.storageUrl).href,
  );
  const inBooks = await Promise.all(
    [...new Set([model.bookUrl, ...books])].map(async (url) => {
      const { data } = await model.loadPeople(await model.loadAddressBook(url));
      return Promise.all(data.map(async ({ id }) => (await model.loadContact(id)).data));
    }),
  );
  const people = new Map<string, SharingPerson>();
  for (const { webId, name } of [...flat.map(({ data }) => data), ...inBooks.flat()])
    if (webId && webId !== session.webId) people.set(webId, { webId, displayName: name });
  return [...people.values()].sort((a, b) =>
    (a.displayName as string).localeCompare(b.displayName as string),
  );
}
const readings = new WeakMap<typeof globalThis.fetch, Promise<SharingPerson[]>>();

export interface Contacts {
  people: readonly SharingPerson[];
  status: "loading" | "ready" | "error";
}
/** Contacts for the guest picker, read once per session when something first needs them. */
export function useContacts(session: PodSession, enabled: boolean): Contacts {
  const [contacts, setContacts] = useState<Contacts>({ people: [], status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let reading = readings.get(session.fetch);
    if (!reading) {
      reading = readContacts(session);
      readings.set(session.fetch, reading);
      // A failed reading is tried again by the next thing that needs it.
      reading.catch(() => readings.delete(session.fetch));
    }
    reading.then(
      (people) => live && setContacts({ people, status: "ready" }),
      () => live && setContacts({ people: [], status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [session, enabled]);
  return contacts;
}
