// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Names for the people who say they shared something. Asking a sender's own server for a name
 * would tell it that the list was viewed (DRV-12), so names come from the person's contacts.
 * The demo's people live inside the demo, so their profiles may be read there.
 */
import { useEffect, useState } from "react";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { resolveDisplayName, shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";

const contacts = new WeakMap<PodSession, Promise<ReadonlyMap<string, string>>>();

function contactNames(session: PodSession): Promise<ReadonlyMap<string, string>> {
  let names = contacts.get(session);
  if (!names) {
    names = import("@/apps/photos/lib/data/contacts")
      .then(({ sharingContacts }) => sharingContacts(session))
      .then(
        (people) =>
          new Map(
            people.flatMap(({ webId, displayName }) =>
              displayName ? [[webId, displayName] as const] : [],
            ),
          ),
      );
    contacts.set(session, names);
    // A failed read is asked again the next time the list is opened.
    names.catch(() => contacts.delete(session));
  }
  return names;
}

async function nameOfSharer(session: PodSession, webId: string): Promise<string | undefined> {
  if (session.mode === "demo" && isDemoAddress(webId)) {
    const name = await resolveDisplayName(session, webId);
    return name === shortWebId(webId) ? undefined : name;
  }
  return (await contactNames(session)).get(webId);
}

/** The names known so far, by Account ID; a person without one is shown by their host. */
export function useSharerNames(
  session: PodSession,
  webIds: readonly string[],
): ReadonlyMap<string, string> {
  const key = JSON.stringify([...new Set(webIds)].sort());
  const [found, setFound] = useState<{ session: PodSession; names: ReadonlyMap<string, string> }>();
  useEffect(() => {
    let live = true;
    for (const webId of JSON.parse(key) as string[])
      nameOfSharer(session, webId).then(
        (name) => {
          if (!live || !name) return;
          setFound((current) => ({
            session,
            names: new Map(current?.session === session ? current.names : []).set(webId, name),
          }));
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [session, key]);
  return found?.session === session ? found.names : NONE;
}
const NONE: ReadonlyMap<string, string> = new Map();
