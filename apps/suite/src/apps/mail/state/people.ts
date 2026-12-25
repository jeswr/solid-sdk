// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import type { RecentRecipient, Recipient } from "../lib/address";
import { type MailClient, recentCorrespondents } from "../lib/client";
import { isDraftAddress } from "../lib/model";
import { useMail } from "./mail-context";

/** Addresses are in each contact's own document, so at most this many are read. */
export const MAX_CONTACTS = 200;

export interface People {
  contacts: readonly Recipient[];
  recent: readonly RecentRecipient[];
}
const NOBODY: People = { contacts: [], recent: [] };

/** A person in Contacts, by one of their addresses. */
interface KnownPerson extends Recipient {
  /** Their page in Contacts. */
  href: string;
}
async function readContacts(session: PodSession): Promise<KnownPerson[]> {
  // Loaded on demand: Mail opens without Contacts' code.
  const [{ ContactsModel }, { encodeContactRef }] = await Promise.all([
    import("@/apps/contacts/lib/model/book"),
    import("@/apps/contacts/state/data"),
  ]);
  const book = new ContactsModel(session.fetch, session.storageUrl);
  const entries = (await book.loadPeople(await book.loadAddressBook())).data;
  const found = await mapConcurrent(
    entries.slice(0, MAX_CONTACTS),
    async ({ id }) => {
      try {
        const { name, emails = [] } = (await book.loadContact(id)).data;
        return emails
          .map((email) => email.replace(/^mailto:/i, ""))
          .filter(isDraftAddress)
          .map((email) => ({
            email,
            name,
            href: `/contacts/c/${encodeContactRef(book.bookUrl, id)}`,
          }));
      } catch {
        return [];
      }
    },
    6,
  );
  return found.flat();
}
const contacts = new WeakMap<PodSession, Promise<KnownPerson[]>>();
/** One read per account and visit; a failed read is tried again the next time. */
function contactsOf(session: PodSession): Promise<KnownPerson[]> {
  let reading = contacts.get(session);
  if (!reading) {
    reading = readContacts(session);
    contacts.set(session, reading);
    const folder = new URL("contacts/", session.storageUrl).href;
    // Someone changed since is found the next time. A pod may only say that something changed.
    const stop = session.subscribe((url) => {
      if (!url.startsWith(folder) && !folder.startsWith(url)) return;
      contacts.delete(session);
      stop();
    });
    reading.catch(() => {
      contacts.delete(session);
      stop();
    });
  }
  return reading;
}
/** Reads Contacts again when someone comes back to Mail, perhaps from adding a person there. */
export function useFreshContacts(): void {
  const { session } = useMail();
  useEffect(() => () => void contacts.delete(session), [session]);
}
/** The page in Contacts of whoever has this address, looked up once `wanted`. */
export function useContactPage(email: string | undefined, wanted: boolean): string | undefined {
  const { session } = useMail();
  const [found, setFound] = useState<{ session: PodSession; email: string; href?: string }>();
  useEffect(() => {
    if (!wanted || !email) return;
    let live = true;
    void contactsOf(session).then(
      (people) => {
        const person = people.find((one) => one.email.toLowerCase() === email.toLowerCase());
        if (live) setFound({ session, email, ...(person ? { href: person.href } : {}) });
      },
      () => {
        /* The sender can still be added; Contacts says when it has them already. */
      },
    );
    return () => {
      live = false;
    };
  }, [session, email, wanted]);
  return found?.session === session && found.email === email ? found.href : undefined;
}
/** People to suggest, from Contacts and recent mail; read only once `wanted`. */
export function usePeople(account: string, wanted: boolean): People {
  const { client, session } = useMail();
  const [state, setState] = useState<{ client: MailClient; account: string; people: People }>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const add = (part: Partial<People>) =>
      live &&
      setState((old) => ({
        client,
        account,
        people: {
          ...(old?.client === client && old.account === account ? old.people : NOBODY),
          ...part,
        },
      }));
    // Suggestions are optional: the fields still take typed addresses.
    const ignore = () => {};
    void contactsOf(session).then((found) => add({ contacts: found }), ignore);
    void recentCorrespondents(client, account).then((found) => add({ recent: found }), ignore);
    return () => {
      live = false;
    };
  }, [client, session, account, wanted]);
  return state?.client === client && state.account === account ? state.people : NOBODY;
}
