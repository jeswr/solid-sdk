// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Invitation, InviteeData } from "@jeswr/solid-events";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  type SharingPerson,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { shortWebId } from "@/lib/profile/display-name";
import { count } from "../lib/format";
import { inviteesFrom } from "../lib/forms";
import type { FormGuest } from "../lib/kept-form";
import { sessionGuard } from "../lib/reply-session";
import { useEvents } from "../state/events-context";
import { GuestPicker } from "./guest-picker";
import { InviteInstead } from "./invite-instead";
import { sendInvitations } from "./send-invitations";

export const guestName = (guest: FormGuest) => guest.displayName ?? shortWebId(guest.webId);

/** Who is invited to an existing event: add people, or take someone off. */
export function GuestsDialog({
  event,
  invitees,
  onChange,
  onClose,
}: {
  event: Invitation;
  invitees: readonly InviteeData[];
  onChange(invitees: InviteeData[]): void;
  onClose(): void;
}) {
  const { session, controller } = useEvents();
  const current = sessionGuard(session);
  const [people, setPeople] = useState<SharingPerson[]>([]);
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<InviteeData>();
  const draft = event.publication === "draft";
  const link = event.visibility === "link";
  async function add() {
    setError("");
    let guests: InviteeData[];
    try {
      guests = inviteesFrom(people);
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setBusy(true);
    const list = await controller.invite(event, guests);
    if (!current()) return;
    setBusy(false);
    // A failure has already been explained, and the chosen people stay for another try.
    if (!list) return;
    onChange(list);
    setPeople([]);
    if (send && !draft) void sendInvitations(controller, event, guests, session);
    else toast.success(`${count(guests.length, "guest")} added`);
    onClose();
  }
  async function remove(guest: InviteeData) {
    setRemoving(undefined);
    setBusy(true);
    const list = await controller.uninvite(event, guest.webId as string);
    if (!current()) return;
    setBusy(false);
    if (!list) return;
    onChange(list);
    toast.success(`${guestName(guest)} is no longer invited`);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="ev-dialog"
        onOpenAutoFocus={(focus) => {
          // Focusing the picker opens its suggestions, which would cover the current guests.
          if (!invitees.length) return;
          focus.preventDefault();
          (focus.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Invite people</DialogTitle>
          <DialogDescription>
            {link
              ? "Anyone with the link can already open this event. Add people here to see who hasn't answered."
              : draft
                ? "The people you add can open the event once you publish it."
                : "The people you add can open this event and reply. Nobody else can."}
          </DialogDescription>
        </DialogHeader>
        <GuestPicker
          session={session}
          label="Add people"
          value={people}
          onChange={setPeople}
          exclude={invitees.map(({ webId }) => webId)}
          instead={(person) => <InviteInstead person={person} event={event} />}
        />
        {!draft && (
          <Label className="ev-check">
            <input
              type="checkbox"
              checked={send}
              onChange={(change) => setSend(change.target.checked)}
            />
            Send the invitation to their Solid inbox
          </Label>
        )}
        {error && (
          <p role="alert" className="ev-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button disabled={busy || !people.length} onClick={() => void add()}>
            {busy
              ? "Saving…"
              : people.length
                ? `Invite ${count(people.length, "person", "people")}`
                : "Invite"}
          </Button>
        </DialogFooter>
        {invitees.length > 0 && (
          <section aria-labelledby="ev-invited-title">
            <h3 id="ev-invited-title">Already invited</h3>
            <ul className="ev-people">
              {invitees.map((guest) => (
                <li key={guest.webId ?? guest.displayName}>
                  <span>
                    <strong dir="auto">{guestName(guest)}</strong>
                    {guest.displayName && <small>{shortWebId(guest.webId)}</small>}
                  </span>
                  {guest.webId && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={`Remove ${guestName(guest)}`}
                      onClick={() => setRemoving(guest)}
                    >
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove {removing && guestName(removing)}?</AlertDialogTitle>
              <AlertDialogDescription>
                {link
                  ? "They come off your guest list. They can still open the event if they have the link."
                  : draft
                    ? "They come off your guest list."
                    : "They will no longer be able to open the event. A reply they have already sent stays in your list."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => removing && void remove(removing)}
              >
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
