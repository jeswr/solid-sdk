// AUTHORED-BY Claude Opus 5.6
"use client";
import { PeoplePicker, type PersonWithoutAccount, type SharingPerson } from "@jeswr/suite-ui";
import { type ReactNode, useState } from "react";
import { keepPickerFocus } from "@/apps/chat/components/picker-focus";
import type { PodSession } from "@/lib/session/pod-session";
import { useContacts } from "../state/contacts";

/** The picker never looks a profile up: that would tell its host who is about to be invited. */
const useNoProfile = () => ({ loading: false });

/** Choose guests from contacts by name, or paste a WebID. */
export function GuestPicker({
  session,
  value,
  onChange,
  exclude = [],
  label = "Guests",
  instead,
}: {
  session: PodSession;
  value: readonly SharingPerson[];
  onChange(people: SharingPerson[]): void;
  /** People already invited, left out of the suggestions. */
  exclude?: readonly (string | undefined)[];
  label?: string;
  /** How to invite somebody who has no account, and so can't be a guest here. */
  instead(person: PersonWithoutAccount): ReactNode;
}) {
  const contacts = useContacts(session, true);
  const [query, setQuery] = useState("");
  return (
    <div onPointerDownCapture={keepPickerFocus}>
      <PeoplePicker
        label={label}
        addLabel="Add"
        contacts={{
          people: contacts.people.filter(({ webId }) => !exclude.includes(webId)),
          withoutAccount: contacts.withoutAccount,
          state: { kind: "ready" },
        }}
        instead={instead}
        value={value}
        onChange={onChange}
        query={query}
        onQueryChange={setQuery}
        useProfile={useNoProfile}
      />
      {contacts.status === "error" && (
        <p className="ev-muted">
          Your contacts couldn't be loaded. You can still add someone by pasting their WebID.
        </p>
      )}
    </div>
  );
}
