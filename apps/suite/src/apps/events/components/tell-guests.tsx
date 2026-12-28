// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { count } from "../lib/format";
import { planChange, planOf, skippedText } from "../lib/invitations";

/**
 * Asked on the event's page once a change of when or where is saved. Nobody is told until the
 * person says so, and not answering tells nobody.
 */
export function TellGuests({
  event,
  before,
  guests,
  onTell,
  onEmail,
  onDismiss,
}: {
  event: Invitation;
  /** The event as it was before the first change that nobody has been told of. */
  before: Invitation;
  /** Those with an account, whose inbox can be written to. */
  guests: readonly InviteeData[];
  onTell(): Promise<void>;
  onEmail(): void;
  onDismiss(): void;
}) {
  const id = useId();
  const change = planChange(planOf(before), event);
  const dates = change?.dates;
  const when = dates ? dates.other : change?.when && "time";
  const what = [when, change?.where && "place"].filter(Boolean).join(" and ");
  const about = [what && `You changed the ${what}.`, dates && skippedText(dates)]
    .filter(Boolean)
    .join(" ");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  // On a phone the photo and the buttons can fill the window, and leave the question below it.
  useEffect(() => {
    // Newer browsers answer with a promise, which an effect must not return.
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <section ref={box} className="ev-panel ev-tell" aria-labelledby={id}>
      <h2 id={id}>Tell your guests?</h2>
      <p>{about} Guests see it when they next open the event, but nobody has been told.</p>
      <div className="ev-actions">
        {guests.length > 0 && (
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onTell();
            }}
          >
            {busy ? "Sending…" : `Tell ${count(guests.length, "guest")}`}
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={onEmail}>
          Email guests
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onDismiss}>
          Not now
        </Button>
      </div>
      {guests.length > 0 && (
        <p className="ev-muted ev-small">
          The message goes to their Solid {guests.length === 1 ? "inbox" : "inboxes"}. It says that
          the time or place of an event has changed, and links to it.
        </p>
      )}
    </section>
  );
}
