// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Textarea,
} from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { appItemPage } from "@/lib/app-item";
import type { PodSession } from "@/lib/session/pod-session";
import { ShellLink } from "@/shell/shell-link";
import type { CalendarEvent } from "../lib/model";
import type { EmailDraft } from "../state/guest-email";
import type { Hosting } from "../state/guest-event";
import { type GuestList, guestEmail } from "../state/new-event";
import { eventDateRange } from "../state/view";

type Picker = typeof import("@/apps/events/components/guest-picker").GuestPicker;

function GuestAddresses({
  label,
  addresses,
  remove,
}: {
  label: string;
  addresses: readonly string[];
  remove(address: string): void;
}) {
  if (!addresses.length) return null;
  return (
    <ul aria-label={label}>
      {addresses.map((address) => (
        <li key={address}>
          <span>{address}</span>
          <IconButton
            type="button"
            variant="ghost"
            label={`Remove ${address}`}
            onClick={() => remove(address)}
          >
            <X size={16} aria-hidden="true" />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

export function EventGuests({
  session,
  guests,
  setGuests,
  query,
  setQuery,
  host,
  hosting,
  message,
  byEmail: onlyEmail,
  fromEmail,
  focusGuests,
}: {
  session: PodSession;
  guests: GuestList;
  setGuests(guests: GuestList): void;
  query: string;
  setQuery(value: string): void;
  host: string | undefined;
  hosting: Hosting | undefined;
  message: string;
  /** Events can't hold these dates, so guests only get an email. */
  byEmail: boolean;
  /** The event keeps an email that its guests don't get. */
  fromEmail: boolean;
  focusGuests: boolean;
}) {
  const focus = useRef(focusGuests);
  const { people, emails } = guests;
  const active = !message || onlyEmail || people.length > 0 || emails.length > 0 || Boolean(query);
  const [GuestPicker, setPicker] = useState<Picker>();
  const [failed, setFailed] = useState(false);
  // A chunk that can't be reached offline mustn't take the whole editor with it.
  useEffect(() => {
    if (!active || GuestPicker || failed) return;
    let current = true;
    void import("@/apps/events/components/guest-picker").then(
      (loaded) => {
        if (current) setPicker(() => loaded.GuestPicker);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [active, GuestPicker, failed]);
  const page = host && appItemPage(host, session.storageUrl);
  const byEmail = (value: string) => {
    const email = guestEmail(value);
    if (!email || hosting?.event.visibility === "invitees") return null;
    const listed = emails.some((other) => other.toLowerCase() === email.toLowerCase());
    return (
      <Button
        type="button"
        className="cal-email-guest"
        size="sm"
        variant="outline"
        // Leaving the field closes its suggestions, and would move this button from under a press.
        onMouseDown={(event) => event.button === 0 && event.preventDefault()}
        onClick={() => {
          if (!listed) setGuests({ people, emails: [...emails, email] });
          setQuery("");
        }}
      >
        {listed ? "Already added" : `Add ${email} by email`}
      </Button>
    );
  };
  return (
    <div className="cal-guests">
      {page && (
        <>
          {hosting && hosting.guests.length > 0 && (
            <div>
              <strong>Invited guests</strong>
              <ul aria-label="Invited guests">
                {hosting.guests.map(({ webId, displayName }) => (
                  <li key={webId ?? displayName}>{displayName ?? webId}</li>
                ))}
              </ul>
            </div>
          )}
          <ShellLink href={page.href}>Manage guests and replies in Events</ShellLink>
        </>
      )}
      {message && <p className="cal-muted">{message}</p>}
      {active && (
        <>
          {GuestPicker ? (
            <div
              ref={(node) => {
                if (!node || !focus.current) return;
                focus.current = false;
                node.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus();
              }}
            >
              <GuestPicker
                loadOnFocus
                session={session}
                value={people}
                exclude={[session.webId, ...(hosting?.guests.map(({ webId }) => webId) ?? [])]}
                search={{ query, change: setQuery }}
                onChange={(people) => setGuests({ people, emails })}
                instead={(person) => {
                  const contact = person.emails?.[0] ?? "";
                  if (
                    hosting?.event.visibility !== "invitees" &&
                    guestEmail(query) &&
                    guestEmail(query) === guestEmail(contact)
                  )
                    return null;
                  return byEmail(contact) ?? "Ask for their account ID to invite them.";
                }}
              />
            </div>
          ) : failed ? (
            <div role="alert">
              Couldn't load guests. Your event is still here.{" "}
              <Button type="button" variant="outline" size="sm" onClick={() => setFailed(false)}>
                Try again
              </Button>
            </div>
          ) : (
            <p aria-live="polite">Loading guests…</p>
          )}
          {!GuestPicker && (
            <GuestAddresses
              label="Guests"
              addresses={people.map(({ webId }) => webId)}
              remove={(id) =>
                setGuests({ people: people.filter(({ webId }) => webId !== id), emails })
              }
            />
          )}
          {byEmail(query)}
          <GuestAddresses
            label="Email invitations"
            addresses={emails}
            remove={(address) =>
              setGuests({ people, emails: emails.filter((item) => item !== address) })
            }
          />
          {(people.length > 0 || emails.length > 0 || hosting) && (
            <p className="cal-muted">
              {onlyEmail ? (
                "Guests get an email with the title, time and place. Your description stays here."
              ) : (
                <>
                  {emails.length || hosting?.event.visibility === "link"
                    ? "Anyone with the link can see the event and reply."
                    : "Only invited accounts can open the invitation."}{" "}
                  {fromEmail ? "Guests don't see the email." : "Guests see the description."} You
                  can check before sending.
                </>
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function EmailInvitation({ draft, finish }: { draft: EmailDraft; finish(): void }) {
  const [recipients, setRecipients] = useState(draft.recipients);
  const [error, setError] = useState("");
  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="cal-guest-review">
        <DialogTitle>Event saved</DialogTitle>
        <div className="cal-guest-summary">
          <DialogDescription>
            Send the email invitation in your email app.{" "}
            {draft.link
              ? "Anyone with the link can see the event and reply."
              : "It includes the title, time and place. Your description stays here."}{" "}
            Discarding the email keeps the event.
          </DialogDescription>
          <label htmlFor="cal-email-recipients">Email addresses</label>
          <Textarea
            id="cal-email-recipients"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby="cal-email-hint"
            value={recipients}
            onChange={(event) => {
              setRecipients(event.target.value);
              setError("");
            }}
          />
          <p id="cal-email-hint" className="cal-muted">
            Separate addresses with commas.
          </p>
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="cal-actions" data-form-actions="">
          <Button variant="outline" onClick={finish}>
            Discard email
          </Button>
          <Button
            onClick={() => {
              const problem = draft.open(recipients);
              if (problem) setError(problem);
              else finish();
            }}
          >
            {draft.label}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ReviewGuests({
  event,
  guests,
  hosting,
  onCancel,
  onPrivate,
  onConfirm,
}: {
  event: CalendarEvent;
  guests: GuestList;
  hosting: Hosting | undefined;
  onCancel(): void;
  onPrivate: (() => void) | undefined;
  onConfirm(): void;
}) {
  const { people, emails } = guests;
  const link = emails.length > 0 || hosting?.event.visibility === "link";
  const total = people.length + emails.length;
  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent className="cal-guest-review">
        <AlertDialogTitle>
          {link && !hosting
            ? "Share this event by link?"
            : hosting
              ? "Update the invitation?"
              : `Invite ${total} ${total === 1 ? "guest" : "guests"}?`}
        </AlertDialogTitle>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the invitation details. */}
        <section className="cal-guest-summary" aria-label="Invitation details" tabIndex={0}>
          <AlertDialogDescription>
            {link
              ? "Anyone with the link can see these details and reply."
              : "Only invited accounts can open the invitation. Only you can see replies."}{" "}
            Your calendar and reminders won't be shared.
          </AlertDialogDescription>
          <strong>{event.name}</strong>
          <p>{eventDateRange(event)}</p>
          {event.location && <p>{event.location}</p>}
          {event.description && <p className="cal-description">{event.description}</p>}
          {people.length > 0 && (
            <>
              <strong>Send invitations to</strong>
              <ul>
                {people.map(({ webId }) => (
                  <li key={webId}>{webId}</li>
                ))}
              </ul>
            </>
          )}
          {emails.length > 0 && <p>You'll get an email draft to send to {emails.join(", ")}.</p>}
          {hosting && hosting.guests.length > 0 && (
            <p>We'll tell invited guests if the time or place changes.</p>
          )}
          {hosting && link && <p>Tell anyone you invited by email about changes yourself.</p>}
        </section>
        <div className="cal-actions">
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          {onPrivate && (
            <AlertDialogAction variant="outline" onClick={onPrivate}>
              Only my calendar
            </AlertDialogAction>
          )}
          <AlertDialogAction onClick={onConfirm}>
            {hosting
              ? "Update invitation"
              : emails.length
                ? "Save and share by link"
                : "Save and invite"}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
