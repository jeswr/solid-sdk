// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ListedGuest, RSVP_RESPONSE } from "@jeswr/solid-events";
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
  ErrorState,
  LoadingSkeleton,
} from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { count } from "../lib/format";
import { responseText } from "../lib/invitations";
import { guestsOn, type HostedList, type SeenList } from "../state/guest-list";
import { PeopleList } from "./people-list";
import { Avatar, Tally } from "./replies-panel";

/** The host's switch for the list that everyone with the link can see. */
export function GuestListSwitch({
  shown,
  list,
  answered,
  disabled,
  onShow,
  onHide,
}: {
  /** Whether the event says that its guests can see the list. */
  shown: boolean;
  list: HostedList & { retry(): void };
  /** How many people have answered already. */
  answered: number;
  disabled: boolean;
  onShow(): void;
  onHide(): void;
}) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const { status, earlier } = list;
  return (
    <section className="ev-list-switch" aria-labelledby={`${id}-title`}>
      <div className="ev-panel-heading">
        <h3 id={`${id}-title`}>
          {shown ? "Guests can see who's coming" : "Only you see this list"}
        </h3>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => (shown ? onHide() : setAsking(true))}
        >
          {shown ? "Hide from guests" : "Show to guests"}
        </Button>
      </div>
      {shown && (
        <p className="ev-muted">
          Anyone with the link sees names and answers. Notes and extra guests stay with you. The
          list updates when you open Events.
        </p>
      )}
      {shown && status === "shown" && earlier > 0 && (
        <p className="ev-muted">
          {count(earlier, "person", "people")} answered before you showed the list, so{" "}
          {earlier === 1 ? "isn't" : "aren't"} on it. Anyone who answers again is added.
        </p>
      )}
      {shown && (status === "missing" || status === "error") && (
        <p className="ev-error" role="status">
          {status === "missing"
            ? "Guests can't see the list yet."
            : "Couldn't update what guests see."}{" "}
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={status === "missing" ? onShow : list.retry}
          >
            Try again
          </Button>
        </p>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Show guests who's coming?</AlertDialogTitle>
            <AlertDialogDescription>
              Anyone with the link will see each guest's name and answer. Notes, accounts and how
              many people they bring stay with you. Guests are told before they answer.
              {answered > 0 &&
                ` ${answered === 1 ? "The person who has" : `The ${answered} people who have`} already answered won't be on the list unless they answer again, because they were told that only you would see it.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setAsking(false);
                onShow();
              }}
            >
              Show to guests
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

const ANSWERS = [RSVP_RESPONSE.yes, RSVP_RESPONSE.maybe, RSVP_RESPONSE.no] as const;

/** Who's coming, as a guest with the link sees it. */
export function SeenGuests({
  list,
  date,
}: {
  list: SeenList & { reload(): void };
  /** The picked date of an event that repeats, and what it is called. */
  date?: { day: string; name: string } | undefined;
}) {
  const id = useId();
  const listed = guestsOn(list.guests, date?.day);
  const by = (response: ListedGuest["response"]) =>
    listed.filter((guest) => guest.response === response);
  return (
    <section className="ev-panel" aria-labelledby={`${id}-title`}>
      <div className="ev-panel-heading">
        <h2 id={`${id}-title`}>Who's coming{date && ` on ${date.name}`}</h2>
      </div>
      {list.status === "loading" ? (
        <LoadingSkeleton preset="list" />
      ) : list.status === "error" ? (
        <ErrorState error="unreachable" actions={{ retry: list.reload }} />
      ) : list.status === "missing" ? (
        <p className="ev-muted">The host's guest list isn't here yet.</p>
      ) : listed.length === 0 ? (
        <p className="ev-muted">
          {date
            ? "Nobody is on the list for this date yet. The host's list covers only the next few dates."
            : "Nobody is on the list yet. The host adds new answers."}
        </p>
      ) : (
        <>
          <Tally
            counts={ANSWERS.map((response) => [responseText(response), by(response).length])}
          />
          {ANSWERS.map((response) => {
            const guests = by(response);
            const named = guests.flatMap(({ name }) => name ?? []);
            const rest = guests.length - named.length;
            return (
              guests.length > 0 && (
                <div key={response}>
                  <h3>{responseText(response)}</h3>
                  <PeopleList>
                    {named.map((name, index) => (
                      // Two guests can have the same name.
                      // biome-ignore lint/suspicious/noArrayIndexKey: the list is replaced whole
                      <li key={`${index} ${name}`}>
                        <Avatar name={name} />
                        <span>
                          <strong dir="auto">{name}</strong>
                        </span>
                      </li>
                    ))}
                  </PeopleList>
                  {rest > 0 && (
                    <p className="ev-muted">
                      {named.length ? count(rest, "other") : count(rest, "guest")} without a name
                    </p>
                  )}
                </div>
              )
            );
          })}
          <p className="ev-muted ev-small">
            Names are as each guest gave them. The host adds new answers, so one can take a while to
            show here.
          </p>
        </>
      )}
    </section>
  );
}
