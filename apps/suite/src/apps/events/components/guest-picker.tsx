// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { PeoplePicker, type PersonWithoutAccount, type SharingPerson } from "@jeswr/suite-ui";
import { type ReactNode, useState } from "react";
import { keepPickerFocus } from "@/apps/chat/components/picker-focus";
import { shortWebId } from "@/lib/profile/display-name";
import type { PodSession } from "@/lib/session/pod-session";
import { count } from "../lib/format";
import { pastedPeople } from "../lib/forms";
import { useContacts } from "../state/contacts";

/** The picker never looks a profile up: that would tell its host who is about to be invited. */
const useNoProfile = () => ({ loading: false });

/** Choose guests from contacts by name, or paste one WebID or a list. */
export function GuestPicker({
  session,
  value,
  onChange,
  exclude = [],
  label = "Guests",
  loadOnFocus = false,
  search,
  instead,
}: {
  session: PodSession;
  value: readonly SharingPerson[];
  onChange(people: SharingPerson[]): void;
  /** People already invited, left out of the suggestions. */
  exclude?: readonly (string | undefined)[];
  label?: string;
  /** An appointment might never have guests. Wait until the person uses this field. */
  loadOnFocus?: boolean;
  /** An enclosing form can keep unfinished input and check it before saving. */
  search?: { query: string; change(query: string): void };
  /** How to invite somebody who has no account, and so can't be a guest here. */
  instead(person: PersonWithoutAccount): ReactNode;
}) {
  const [used, setUsed] = useState(false);
  const contacts = useContacts(session, !loadOnFocus || used);
  const [localQuery, setLocalQuery] = useState("");
  const query = search?.query ?? localQuery;
  const setQuery = search?.change ?? setLocalQuery;
  const [pasting, setPasting] = useState("");
  return (
    <div
      onFocusCapture={() => setUsed(true)}
      onPointerDownCapture={keepPickerFocus}
      onPasteCapture={(event) => {
        const pasted = pastedPeople(event.clipboardData.getData("text"));
        if (!pasted) return;
        event.preventDefault();
        const taken = new Set([...exclude, ...value.map(({ webId }) => webId)]);
        const added = pasted
          .filter((webId) => !taken.has(webId))
          .map((webId) => ({
            webId,
            displayName:
              contacts.people.find((person) => person.webId === webId)?.displayName ??
              shortWebId(webId),
          }));
        setPasting(
          added.length
            ? `Added ${count(added.length, "person", "people")}.`
            : "Everyone in that list is here already.",
        );
        if (added.length) onChange([...value, ...added]);
      }}
    >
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
        onChange={(people) => {
          setPasting("");
          onChange(people);
        }}
        query={query}
        onQueryChange={setQuery}
        useProfile={useNoProfile}
      />
      <p role="status" className={pasting ? "ev-muted" : "sr-only"}>
        {pasting}
      </p>
      {contacts.status === "error" && (
        <p className="ev-muted">
          Your contacts couldn't be loaded. You can still paste an account ID.
        </p>
      )}
    </div>
  );
}
