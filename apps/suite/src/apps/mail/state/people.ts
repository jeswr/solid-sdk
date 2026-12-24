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

async function readContacts(session: PodSession): Promise<Recipient[]> {
  // Loaded on demand: Mail opens without Contacts' code.
  const { ContactsModel } = await import("@/apps/contacts/lib/model/book");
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
          .map((email) => ({ email, name }));
      } catch {
        return [];
      }
    },
    6,
  );
  return found.flat();
}
const contacts = new WeakMap<PodSession, Promise<Recipient[]>>();
/** One read per account and visit; a failed read is tried again the next time. */
function contactsOf(session: PodSession): Promise<Recipient[]> {
  let reading = contacts.get(session);
  if (!reading) {
    reading = readContacts(session);
    contacts.set(session, reading);
    reading.catch(() => contacts.delete(session));
  }
  return reading;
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
