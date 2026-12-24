// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Invitation } from "@jeswr/solid-events";
import { Button, type PersonWithoutAccount } from "@jeswr/suite-ui";
import { Mail } from "lucide-react";
import { guestPage, invitationEmail } from "../lib/links";

/** How to invite somebody without an account to an event that is already made: by its link when
 * that opens for anyone, and otherwise with a copy that does. */
export function InviteInstead({
  person,
  event,
}: {
  person: PersonWithoutAccount;
  event: Invitation;
}) {
  if (event.visibility !== "link")
    return (
      <p>
        Only people with an account can open this event. To invite {person.displayName},{" "}
        {event.publication === "draft"
          ? 'edit the event and choose "Anyone with the link".'
          : 'choose "Let anyone with the link open it" under More actions on the event.'}
      </p>
    );
  if (event.publication === "draft")
    return <p>They won't need one: publish the event, then send them its link.</p>;
  const to = person.emails?.slice(0, 1) ?? [];
  return (
    <>
      <p>They don't need one: anyone with the link can open this event and reply.</p>
      <Button asChild variant="outline" size="sm">
        <a href={invitationEmail(event, guestPage(event.url, window.location.origin), to)}>
          <Mail size={16} aria-hidden="true" />
          Email invitation
        </a>
      </Button>
    </>
  );
}
