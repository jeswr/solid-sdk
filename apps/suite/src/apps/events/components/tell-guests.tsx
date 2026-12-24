// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import { Button } from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import { changedText, changesBetween, type WhenWhere } from "../lib/changes";
import { count } from "../lib/format";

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
  /** When and where it was the last time that guests were told, or before the first change. */
  before: WhenWhere;
  /** Those with an account, whose inbox can be written to. */
  guests: readonly InviteeData[];
  onTell(): Promise<void>;
  onEmail(): void;
  onDismiss(): void;
}) {
  const id = useId();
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
      <p>
        You changed {changedText(changesBetween(before, event))}. Guests see it when they next open
        the event, but nobody has been told.
      </p>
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
          an event has changed, and links to it.
        </p>
      )}
    </section>
  );
}
