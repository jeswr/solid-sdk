// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { EventData, Invitation, InviteeData } from "@jeswr/solid-events";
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
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  type SharingPerson,
  Textarea,
} from "@jeswr/suite-ui";
import { DateTimeField, type DateTimeValue } from "@jeswr/suite-ui/date-time";
import { useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { defaultTimes, followStart, invitationForm, inviteesFrom } from "../lib/forms";
import { GuestPicker } from "./guest-picker";
import { guestName } from "./guests-dialog";

/** What to do once the details are saved. */
export interface GuestChanges {
  added: InviteeData[];
  removed: string[];
  /** Tell the new guests through their inboxes once the event is published. */
  send: boolean;
}
const LOCALE = "en-GB";
const instant = (date: Date | undefined): DateTimeValue | null =>
  date ? { kind: "dateTime", dateTime: date.toISOString() } : null;
const dateOf = (value: DateTimeValue | null) =>
  value?.kind === "dateTime" ? new Date(value.dateTime) : null;
const asPeople = (invitees: readonly InviteeData[]): SharingPerson[] =>
  invitees.flatMap((guest) =>
    guest.webId ? [{ webId: guest.webId, displayName: guestName(guest) }] : [],
  );

export function EventForm({
  session,
  onClose,
  existing,
  template,
  invitees,
  onSave,
}: {
  session: PodSession;
  onClose(): void;
  existing?: Invitation | undefined;
  /** Details to start a new event from, such as an event being duplicated. */
  template?: Partial<Invitation> | undefined;
  /** Who is invited now, or to start with; undefined when an event's guest list is not known. */
  invitees?: readonly InviteeData[] | undefined;
  onSave(data: EventData, guests: GuestChanges): void;
}) {
  const from = existing ?? template;
  const [initial] = useState(() => defaultTimes(new Date()));
  const [start, setStart] = useState(() => instant(from?.startDate ?? initial.start));
  const [end, setEnd] = useState(() => instant(from ? from.endDate : initial.end));
  const [deadline, setDeadline] = useState(() => instant(from?.rsvpDeadline));
  const [visibility, setVisibility] = useState(from?.visibility ?? "invitees");
  const invited = invitees ?? [];
  const unknown = !!existing && !invitees;
  const [people, setPeople] = useState(() => asPeople(invited));
  const [send, setSend] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ data: EventData; guests: GuestChanges }>();
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const publication = useRef<"draft" | "published">("draft");
  const more = useRef<HTMLDetailsElement>(null);
  const draft = !existing || existing.publication === "draft";
  const touch = () => setDirty(true);
  const close = () => (dirty ? setLeaving(true) : onClose());
  const finish = (data: EventData, guests: GuestChanges) => {
    onSave(data, guests);
    onClose();
  };
  function submit(form: FormData) {
    for (const [value, what] of [
      [start, "the start"],
      [end, "the end"],
      [deadline, "the reply date"],
    ] as const)
      if (value?.kind === "date")
        throw new Error(`Add a time to ${what}, for example "Saturday 7pm".`);
    if (!start) throw new Error("Choose when the event starts.");
    form.set("publication", existing && !draft ? existing.publication : publication.current);
    const data = invitationForm(form, session.webId, existing);
    const chosen = inviteesFrom(data.visibility === "invitees" || existing ? people : []);
    const publishing = draft && data.publication === "published";
    if (publishing && data.visibility === "invitees" && !unknown && !chosen.length)
      throw new Error("Add at least one guest, or let anyone with the link open it.");
    const before = new Set(existing ? invited.map(({ webId }) => webId) : []);
    const now = new Set(chosen.map(({ webId }) => webId));
    return {
      data,
      guests: {
        added: chosen.filter(({ webId }) => !before.has(webId)),
        removed: [...before].filter((webId): webId is string => !!webId && !now.has(webId)),
        send,
      },
    };
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="ev-dialog ev-form-dialog">
        <DialogHeader>
          <DialogTitle>
            {existing ? "Edit event" : template ? "Duplicate event" : "New event"}
          </DialogTitle>
          <DialogDescription>
            {existing
              ? "Guests keep the same link and see your changes when they next open it."
              : "Nobody can see it until you publish it."}
          </DialogDescription>
        </DialogHeader>
        {pending && (
          <section aria-labelledby="ev-publish-title" className="ev-form">
            <h3 id="ev-publish-title">Publish this event?</h3>
            <p>
              {pending.data.visibility === "link"
                ? "Anyone with the link will be able to open it and reply."
                : "The people you invited will be able to open it and reply."}
            </p>
            <div className="ev-form-buttons">
              <Button variant="outline" onClick={() => setPending(undefined)}>
                Keep editing
              </Button>
              <Button onClick={() => finish(pending.data, pending.guests)}>Publish</Button>
            </div>
          </section>
        )}
        <form
          hidden={!!pending}
          className="ev-form"
          onChange={touch}
          onInvalidCapture={() => more.current?.setAttribute("open", "")}
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            try {
              const result = submit(new FormData(event.currentTarget));
              if (existing?.publication === "draft" && result.data.publication === "published")
                setPending(result);
              else finish(result.data, result.guests);
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : "Check the details above.");
            }
          }}
        >
          <div>
            <Label htmlFor="ev-name">Name</Label>
            <Input
              id="ev-name"
              name="name"
              required
              maxLength={200}
              defaultValue={from?.name}
              placeholder="Board games evening"
            />
          </div>
          <div>
            <Label htmlFor="ev-description">Description (optional)</Label>
            <Textarea
              id="ev-description"
              name="description"
              rows={3}
              maxLength={20000}
              defaultValue={from?.description}
              placeholder="What's planned, and what to bring"
            />
          </div>
          <fieldset className="ev-section">
            <legend>When</legend>
            <div className="ev-form-grid">
              <DateTimeField
                label="Starts"
                locale={LOCALE}
                value={start}
                onChange={(value) => {
                  const next = dateOf(value);
                  if (next)
                    setEnd((was) =>
                      instant(followStart(dateOf(was), dateOf(start), next) ?? undefined),
                    );
                  setStart(value);
                }}
              />
              <DateTimeField
                label="Ends (optional)"
                locale={LOCALE}
                value={end}
                onChange={setEnd}
                referenceDate={dateOf(start) ?? initial.start}
              />
            </div>
            <input type="hidden" name="startDate" value={dateOf(start)?.toISOString() ?? ""} />
            <input type="hidden" name="endDate" value={dateOf(end)?.toISOString() ?? ""} />
          </fieldset>
          <fieldset className="ev-section">
            <legend>Where</legend>
            <div className="ev-form-grid">
              <div>
                <Label htmlFor="ev-location">Place</Label>
                <Input
                  id="ev-location"
                  name="location"
                  maxLength={500}
                  defaultValue={from?.location}
                  placeholder="The Blue Door"
                />
              </div>
              <div>
                <Label htmlFor="ev-address">Address</Label>
                <Input
                  id="ev-address"
                  name="address"
                  maxLength={1000}
                  defaultValue={from?.address}
                  autoComplete="off"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="ev-online">Online link</Label>
              <Input
                id="ev-online"
                name="onlineUrl"
                type="url"
                defaultValue={from?.onlineUrl}
                placeholder="https://"
              />
            </div>
          </fieldset>
          <fieldset className="ev-section">
            <legend>Who can open it</legend>
            {existing ? (
              <p className="ev-muted">
                {visibility === "link"
                  ? "Anyone with the link."
                  : `Only people you invite.${existing.guestListVisible ? " Guests can see who is coming." : ""}`}{" "}
                To change this, duplicate the event.
              </p>
            ) : (
              <div className="ev-choices">
                <Label className="ev-choice">
                  <input
                    type="radio"
                    name="visibility"
                    value="invitees"
                    checked={visibility === "invitees"}
                    onChange={() => setVisibility("invitees")}
                  />
                  <span>
                    <strong>Only people I invite</strong>
                    <small>
                      Choose guests by name. Each signs in with their own Solid account to open it
                      and reply.
                    </small>
                  </span>
                </Label>
                <Label className="ev-choice">
                  <input
                    type="radio"
                    name="visibility"
                    value="link"
                    checked={visibility === "link"}
                    onChange={() => setVisibility("link")}
                  />
                  <span>
                    <strong>Anyone with the link</strong>
                    <small>
                      Share it by email or in a group chat. Nobody needs an account, and whoever has
                      the link can open it and reply.
                    </small>
                  </span>
                </Label>
              </div>
            )}
            {unknown && (
              <p className="ev-muted">
                Your guest list couldn't be loaded, so you can't change it here just now.
              </p>
            )}
            {visibility === "invitees" && !unknown && (
              <>
                <GuestPicker
                  session={session}
                  value={people}
                  onChange={(next) => {
                    touch();
                    setPeople(next);
                  }}
                />
                {existing && !draft && (
                  <p className="ev-muted">
                    Anyone you remove here loses access when you save. Their replies are kept.
                  </p>
                )}
                {!existing && (
                  <Label className="ev-check">
                    <input
                      type="checkbox"
                      name="guestListVisible"
                      defaultChecked={from?.guestListVisible}
                    />
                    Guests can see who else is coming
                  </Label>
                )}
                <Label className="ev-check">
                  <input
                    type="checkbox"
                    checked={send}
                    onChange={(change) => setSend(change.target.checked)}
                  />
                  {draft
                    ? "Send it to their Solid inbox when I publish"
                    : "Send it to new guests' Solid inbox"}
                </Label>
              </>
            )}
          </fieldset>
          <details
            ref={more}
            className="ev-more"
            open={!!(from?.capacity !== undefined || from?.rsvpDeadline || from?.image)}
          >
            <summary>More options</summary>
            <div className="ev-form">
              <div className="ev-form-grid">
                <DateTimeField
                  label="Reply by"
                  locale={LOCALE}
                  value={deadline}
                  onChange={setDeadline}
                />
                <div>
                  <Label htmlFor="ev-capacity">Number of places</Label>
                  <Input
                    id="ev-capacity"
                    name="capacity"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={1000000}
                    step={1}
                    defaultValue={from?.capacity}
                  />
                </div>
              </div>
              <input
                type="hidden"
                name="rsvpDeadline"
                value={dateOf(deadline)?.toISOString() ?? ""}
              />
              <div>
                <Label htmlFor="ev-image">Cover image address</Label>
                <Input
                  id="ev-image"
                  name="image"
                  type="url"
                  defaultValue={from?.image}
                  placeholder="https://"
                />
              </div>
            </div>
          </details>
          {error && (
            <p role="alert" className="ev-error">
              {error}
            </p>
          )}
          <div className="ev-form-buttons">
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            {draft ? (
              <>
                {/* First in the form, so that Enter in a field saves a draft and never publishes. */}
                <Button
                  type="submit"
                  variant="outline"
                  onClick={() => {
                    publication.current = "draft";
                  }}
                >
                  Save draft
                </Button>
                <Button
                  type="submit"
                  onClick={() => {
                    publication.current = "published";
                  }}
                >
                  Publish
                </Button>
              </>
            ) : (
              <Button type="submit">Save changes</Button>
            )}
          </div>
        </form>
        <AlertDialog open={leaving} onOpenChange={setLeaving}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {existing ? "Discard your changes?" : "Discard this event?"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                What you have entered here hasn't been saved.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onClose}>
                Discard
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
