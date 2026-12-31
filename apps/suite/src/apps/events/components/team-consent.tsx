// AUTHORED-BY GPT-6.3 Astra
"use client";
import { type Invitation, publicName, type RsvpData } from "@jeswr/solid-events";
import { Input, Label } from "@jeswr/suite-ui";
import { useId } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { nameList } from "../lib/format";
import { responseText } from "../lib/invitations";
import { useContacts } from "../state/contacts";
import { nameOf } from "./hosting-controls";

export function TeamConsent({
  session,
  event,
  checked,
  disabled,
  change,
  name,
  edit,
  response,
  when,
}: {
  session: PodSession;
  event: Invitation;
  checked: boolean;
  disabled: boolean;
  change(yes: boolean): void;
  name: string;
  edit(value: string): void;
  response: RsvpData["response"];
  when: string | undefined;
}) {
  const id = useId();
  const contacts = useContacts(session, true);
  const hosts = event.coHosts ?? [];
  const names = hosts.map((c) => nameOf(contacts, c));
  const safe = publicName(name);
  return (
    <fieldset className="ev-host-stack ev-team-consent" disabled={disabled}>
      <legend className="sr-only">Who can see your answer</legend>
      <label className="ev-host-check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => change(e.target.checked)}
          aria-describedby={`${id}-privacy`}
        />
        <span>Share this answer and date with {nameList(names, names.length)}?</span>
      </label>
      <details>
        <summary>Co-host accounts</summary>
        <ul className="ev-host-list">
          {hosts.map((webId, i) => (
            <li key={webId}>
              <bdi>{names[i]}</bdi> · <bdi>{webId}</bdi>
            </li>
          ))}
        </ul>
      </details>
      {checked && (
        <div className="ev-host-field">
          <Label htmlFor={id}>Name for co-hosts (optional)</Label>
          <Input
            autoComplete="off"
            name="sharedName"
            id={id}
            value={name}
            onChange={(e) => edit(e.target.value)}
            dir="auto"
            maxLength={100}
          />
          <p className="ev-notice" role="status">
            They’ll see <bdi>{safe || "Guest"}</bdi> · {responseText(response)} · {when}
          </p>
          {!!name && !safe && (
            <p className="ev-muted">We’ll leave out that name. Use a name without an address.</p>
          )}
        </div>
      )}
      <p className="ev-muted" id={`${id}-privacy`}>
        Only the host sees your full reply, including your account, note and extra guests. A private
        update hides your answer at the next host refresh. Earlier copies may remain.
      </p>
    </fieldset>
  );
}

export function TeamDescription({ event, session }: { event: Invitation; session: PodSession }) {
  const contacts = useContacts(session, true);
  const team = event.coHosts ?? [];
  const writer = event.updateAuthor;
  const former = writer && writer !== event.organizer && !team.includes(writer);
  return (
    <>
      {event.hostUpdate && writer && (
        <section className="ev-panel" aria-label="Notice from the host">
          <h2>Notice from the host</h2>
          <p className="ev-description" dir="auto">
            {event.hostUpdate}
          </p>
          <p className="ev-muted">
            Written by <bdi>{nameOf(contacts, writer)}</bdi>
            {former && " (former co-host)"} · Approved by{" "}
            <bdi>{nameOf(contacts, event.organizer)}</bdi>
          </p>
        </section>
      )}
      <details className="ev-host-stack ev-team-details">
        <summary>Host and co-host accounts</summary>
        <p className="ev-muted">
          Host · <bdi>{event.organizer}</bdi>
        </p>
        {team.map((webId) => (
          <p className="ev-muted" key={webId}>
            Co-host · <bdi>{webId}</bdi>
          </p>
        ))}
      </details>
    </>
  );
}
