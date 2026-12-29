// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { PeoplePicker, type PeoplePickerProps } from "@jeswr/suite-ui";
import { useContext, useEffect, useState } from "react";
import { SessionContext } from "@/lib/session/shell-pod-session";
import { type KnownPerson, readContacts } from "./contacts";

const MAX_NAMED = 3;

/** The people picker with the signed-in person's own contacts, read when it first shows. */
export function ContactPicker({
  contacts,
  except = [],
  ...picker
}: Omit<PeoplePickerProps, "contacts"> & {
  /** Offer these people instead of the address book. */
  contacts?: readonly KnownPerson[] | undefined;
  /** Account IDs not to offer, such as people who already have access. */
  except?: readonly string[];
}) {
  const state = useContext(SessionContext);
  const session = contacts || state.status !== "ready" ? undefined : state.session;
  const [read, setRead] = useState<{
    session: typeof session;
    people: KnownPerson[];
    status: "loading" | "ready" | "failed";
  }>();
  useEffect(() => {
    if (!session) return;
    let live = true;
    const people = new Map<string, KnownPerson>();
    const show = (status: "loading" | "ready" | "failed") => {
      if (live) setRead({ session, people: [...people.values()], status });
    };
    show("loading");
    void (async () => {
      try {
        for await (const batch of readContacts(session)) {
          for (const person of batch)
            people.set(person.webId ?? `${person.displayName} ${person.emails}`, person);
          if (!live) return;
          show("loading");
        }
        show("ready");
      } catch {
        show("failed");
      }
    })();
    return () => {
      live = false;
    };
  }, [session]);
  const current = session && read?.session === session ? read : undefined;
  const known = contacts ?? current?.people ?? [];
  const people = known.flatMap(({ webId, ...person }) =>
    webId && !except.includes(webId) ? [{ ...person, webId }] : [],
  );
  const loading = !!session && !people.length && (current?.status ?? "loading") === "loading";
  const query = picker.query.trim().toLowerCase();
  const unreachable = query
    ? known.filter(
        ({ webId, displayName, emails = [] }) =>
          !webId && [displayName, ...emails].some((text) => text?.toLowerCase().includes(query)),
      )
    : [];
  const names = [
    ...new Set(unreachable.map(({ displayName, emails }) => displayName || emails?.[0])),
  ];
  return (
    <>
      <PeoplePicker
        {...picker}
        contacts={{
          people,
          state: { kind: loading ? "loading" : "ready" },
          requireChoice:
            (!!session && current?.status !== "ready") ||
            unreachable.length > 0 ||
            known.some(
              ({ webId, displayName }) =>
                !!webId && except.includes(webId) && displayName?.toLowerCase().includes(query),
            ),
        }}
      />
      {names.length > 0 && names.length <= MAX_NAMED && (
        <p role="status" className="text-sm text-muted-foreground">
          There's no account ID in Contacts for {names.join(", ")}. Paste one here, or add it to the
          contact.
        </p>
      )}
      {current?.status === "failed" && (
        <p role="status" className="text-sm text-muted-foreground">
          Some contacts couldn't be loaded. You can still paste an account ID.
        </p>
      )}
    </>
  );
}
