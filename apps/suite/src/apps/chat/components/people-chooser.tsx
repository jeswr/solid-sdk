// AUTHORED-BY Claude Opus 5.6
"use client";
/** What starting a conversation and adding people share: whom they offer, and what they say of them. */
import type { PeoplePickerProps, SharingPerson } from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import type { ChatClient } from "../lib/client";
import { personLabel } from "../lib/text";
import { useChat, useRooms } from "../state/chat-context";
import { matchingPeople, useContactPeople } from "../state/contacts";
import { EmailInstead } from "./email-instead";
import { nameWithoutAsking } from "./remote-room";
import { UnblockButton } from "./safety";

/** Shown under the field: what can be typed there, for somebody who has not met an account ID. */
export const WHO_HELP =
  "Type a name from your contacts, or paste a person's Solid account ID, which starts with https://";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** People in one's own rooms by the names already read, so whoever one talks to can be found. */
function useRoomPeople(): SharingPerson[] {
  const { client, blocked } = useChat();
  const rooms = useRooms();
  const found = new Map<string, SharingPerson>();
  for (const room of rooms.data ?? []) {
    // The member list of a room in another pod, or a SolidOS chat, is anybody's to write.
    if ("error" in room || room.remote || room.solidOs) continue;
    for (const webId of room.members) {
      // Not remembered between renders: names come in while the form is open.
      const displayName = client.knownName(webId);
      if (webId !== client.webId && displayName && !blocked.ids.has(webId))
        found.set(webId, { webId, displayName });
    }
  }
  return [...found.values()];
}

/** The picker's `contacts`: the address book first, then people one shares a room with. */
export function usePickerContacts(
  query: string,
  without: readonly string[] = [],
): PeoplePickerProps["contacts"] {
  const contacts = useContactPeople();
  const met = useRoomPeople();
  const listed = new Set(contacts.people.map(({ webId }) => webId));
  const people = matchingPeople(
    [...contacts.people, ...met.filter(({ webId }) => !listed.has(webId))].filter(
      ({ webId }) => !without.includes(webId),
    ),
    query,
  );
  const typed = query.trim();
  return {
    people,
    withoutAccount: contacts.withoutAccount,
    onRetry: contacts.retry,
    // Said once somebody is looked for: until then, and for an address, nothing is missing.
    state:
      !typed || people.length > 0 || /[/:]/.test(typed)
        ? { kind: "ready" }
        : contacts.status === "loading"
          ? { kind: "loading" }
          : contacts.status === "error"
            ? { kind: "error", code: "unreachable" }
            : { kind: "ready" },
  };
}

/** Which of these accounts nothing could be found at, once each has been asked. */
function useMissingAccounts(client: ChatClient, people: readonly string[]): string[] {
  const key = JSON.stringify(people);
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    for (const webId of JSON.parse(key) as string[])
      void client
        .isAccount(webId)
        .then(
          (found) => live && found === false && setMissing((known) => new Set(known).add(webId)),
        );
    return () => {
      live = false;
    };
  }, [client, key]);
  return people.filter((webId) => missing.has(webId));
}

/** What to know about the people chosen, and about an email nobody was found for. */
export function PeopleNotes({
  people,
  query,
  contacts,
}: {
  people: readonly SharingPerson[];
  query: string;
  contacts: PeoplePickerProps["contacts"];
}) {
  const { client, blocked } = useChat();
  // An address from Contacts was checked by whoever saved it, or is theirs to correct there.
  const missing = useMissingAccounts(
    client,
    people.filter(({ displayName }) => !displayName).map(({ webId }) => webId),
  );
  const typed = query.trim();
  const nobody =
    EMAIL.test(typed) &&
    contacts.state.kind === "ready" &&
    ![...contacts.people, ...(contacts.withoutAccount ?? [])].some(({ emails }) =>
      emails?.some((email) => email.toLowerCase() === typed.toLowerCase()),
    );
  const shut = people.filter(({ webId }) => blocked.ids.has(webId));
  return (
    <>
      {nobody && (
        <div className="su-instead" role="status">
          <p>
            Nobody in your contacts has this email. Conversations need a Solid account: ask them for
            their account ID, or email them instead.
          </p>
          <EmailInstead person={{ displayName: typed, emails: [typed] }} />
        </div>
      )}
      {missing.map((webId) => (
        <p key={webId} className="chat-hint" role="status">
          Chat couldn't find a Solid account at {personLabel(webId)}. Check the account ID with
          them: if it's wrong, nobody can open this conversation with it.
        </p>
      ))}
      {shut.map(({ webId, displayName }) => {
        const name = displayName || nameWithoutAsking(client, webId);
        return (
          <div key={webId} className="su-instead">
            <p>You've blocked {name}, so you won't see what they write.</p>
            <UnblockButton webId={webId} name={name} />
          </div>
        );
      })}
    </>
  );
}
