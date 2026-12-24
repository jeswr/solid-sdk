// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import type { ChatClient } from "../lib/client";
import { useChat } from "./chat-context";
import { type ContactPeople, loadNames, loadPeople } from "./contact-people";

export { contactName, MAX_PICKER_CONTACTS } from "./contact-people";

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
const NOBODY: ContactPeople = { people: [], withoutAccount: [] };
/** People from Contacts for the pickers; empty while loading and when they can't be read. */
export function useContactPeople(): ContactPeople {
  const { client } = useChat();
  const [state, setState] = useState<{ client: ChatClient; contacts: ContactPeople }>();
  useEffect(() => {
    let live = true;
    void loadPeople(client).then(
      (contacts) => live && setState({ client, contacts }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client]);
  return state?.client === client ? state.contacts : NOBODY;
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
