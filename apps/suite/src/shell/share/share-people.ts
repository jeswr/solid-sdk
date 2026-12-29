// AUTHORED-BY Claude Opus 5.6
"use client";
import type { SharingPerson } from "@jeswr/suite-ui";
import { useContext, useEffect, useMemo, useState } from "react";
import { loadDisplayName, resolveDisplayName, shortWebId } from "@/lib/profile/display-name";
import { SessionContext } from "@/lib/session/shell-pod-session";
import type { PodSession } from "@/lib/session/types";
import { loadSharingContacts, type SharingContacts } from "./contacts";

const NO_CONTACTS: SharingContacts = { people: [], unaddressed: [] };

/** The signed-in account, once it is ready. */
export function useShareSession(): PodSession | undefined {
  const context = useContext(SessionContext);
  return context.status === "ready" ? context.session : undefined;
}

/**
 * The account's contacts, read once when the dialog's content mounts. Contacts only help to find
 * people, so a failure leaves the list empty: an account address can still be entered.
 */
export function useShareContacts(
  session: PodSession | undefined,
  supplied: SharingPerson[] | undefined,
): SharingContacts {
  const [loaded, setLoaded] = useState<{ session: PodSession; contacts: SharingContacts }>();
  const wanted = !supplied;
  useEffect(() => {
    if (!session || !wanted) return;
    let live = true;
    // Only the whole list: a typed name could mean someone in a book that is still being read.
    void loadSharingContacts(session).then(
      (contacts) => {
        if (live) setLoaded({ session, contacts });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [session, wanted]);
  return useMemo(() => {
    if (supplied) return { people: supplied, unaddressed: [] };
    return loaded && loaded.session === session ? loaded.contacts : NO_CONTACTS;
  }, [supplied, loaded, session]);
}

/**
 * Names for the people in a sharing list: their profile's name, else the one in Contacts.
 * Undefined while unknown, so the caller can show the address instead of a guess.
 */
export function useShareNames(
  session: PodSession | undefined,
  webIds: readonly string[],
  contacts: readonly SharingPerson[] = [],
): (webId: string) => string | undefined {
  const [names, setNames] = useState<{ session: PodSession; found: ReadonlyMap<string, string> }>();
  const key = JSON.stringify([...new Set(webIds)].sort());
  useEffect(() => {
    if (!session) return;
    let live = true;
    // `resolveDisplayName` answers "You" for the account itself; the list shows its own name.
    for (const webId of JSON.parse(key) as string[])
      void (
        webId === session.webId
          ? loadDisplayName(session, webId)
          : resolveDisplayName(session, webId)
      ).then((name) => {
        // The host is that module's stand-in for a profile it could not read.
        if (!live || name === shortWebId(webId)) return;
        setNames((before) => ({
          session,
          found: new Map(before?.session === session ? before.found : []).set(webId, name),
        }));
      });
    return () => {
      live = false;
    };
  }, [session, key]);
  return (webId) =>
    (names?.session === session ? names?.found.get(webId) : undefined) ??
    // The account's own name is known even when its profile cannot be read.
    (webId === session?.webId && session.displayName !== shortWebId(webId)
      ? session.displayName
      : undefined) ??
    contacts.find((person) => person.webId === webId)?.displayName;
}
