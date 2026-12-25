// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  EVENT_STATUS,
  eventDocumentUrl,
  guestListAvailable,
  type Invitation,
  readInvitation,
  repliesOn,
  showsGuestList,
} from "@jeswr/solid-events";
import { Button, EmptyState, ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { CalendarPlus, LockKeyhole } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { entriesICal } from "@/apps/calendar/state/add-to-calendar";
import { OpenWithAccount } from "@/components/open-with-account";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { saveBlob } from "@/lib/native/save-file";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarEntry } from "../lib/calendar";
import { hostOf } from "../lib/format";
import {
  type Answers,
  changeSince,
  currentDay,
  dateOn,
  dayText,
  inOrganisersPod,
  onlyOn,
  readAnswers,
} from "../lib/invitations";
import { calendarFileName } from "../lib/links";
import { repeatText } from "../lib/repeat-text";
import { useSeenList } from "../state/guest-list";
import { useReplies } from "../state/replies";
import { invitationFetch } from "../state/transport";
import { EventDates } from "./event-dates";
import { EventHeader } from "./event-view";
import { SeenGuests } from "./guest-list";
import { RepliesPanel } from "./replies-panel";
import { RsvpPanel } from "./rsvp-panel";

type State =
  | { step: "loading" }
  | { step: "ready"; event: Invitation }
  | { step: "denied" }
  | { step: "failed" };

/**
 * Someone else's event, opened from the inbox or from its link. The first reading carries no
 * sign-in to a host the person has not agreed to; if the host then refuses, the person can
 * choose to open that address with their account.
 */
export function GuestInvitation({
  url,
  session,
  onOpened,
  onReplied,
  notice,
  signIn,
  focus = false,
}: {
  url: string;
  session: PodSession | undefined;
  onOpened?: ((event: Invitation) => void) | undefined;
  onReplied?: ((event: Invitation) => void) | undefined;
  notice?: ((event: Invitation) => ReactNode) | undefined;
  /** Shown to someone without an account when the invitation needs one. */
  signIn?: ReactNode;
  focus?: boolean;
}) {
  const fetch = useMemo(() => invitationFetch(session, url), [session, url]);
  const [state, setState] = useState<State>({ step: "loading" });
  const read = useCallback(async () => readInvitation(fetch, eventDocumentUrl(url)), [fetch, url]);
  const show = useCallback(
    (event: Invitation) => {
      setState({ step: "ready", event });
      onOpened?.(event);
    },
    [onOpened],
  );
  /** The event as it is now, never a copy the browser kept. */
  const again = useCallback(async () => {
    const event = await readInvitation(
      (input, init) => fetch(input, { ...init, cache: "no-store" }),
      eventDocumentUrl(url),
    );
    show(event);
    return event;
  }, [fetch, url, show]);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the read
  useEffect(() => {
    let live = true;
    setState({ step: "loading" });
    read().then(
      (event) => live && show(event),
      (error: unknown) => {
        if (!live) return;
        const status = (error as { status?: number }).status;
        setState({ step: status === 401 || status === 403 ? "denied" : "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [read, show, attempt]);
  if (state.step === "loading") return <LoadingSkeleton preset="list" />;
  if (state.step === "ready")
    return (
      <ReadyInvitation
        event={state.event}
        fetch={fetch}
        session={session}
        again={again}
        onReplied={onReplied}
        notice={notice?.(state.event)}
        focus={focus}
      />
    );
  if (state.step === "failed")
    return (
      <>
        <ErrorState error="unreachable" actions={{ retry: () => setAttempt((n) => n + 1) }} />
        <p className="ev-muted">
          {isDemoAddress(url)
            ? "This invitation is part of the demo, which exists only in the browser it was made in."
            : `Couldn't open the invitation at ${hostOf(url) ?? "that address"}. The link may be incomplete, or the event may have been deleted. Ask the host to send it again.`}
        </p>
      </>
    );
  const grant = session?.mode === "solid" ? session.grantResource : undefined;
  if (!grant)
    return (
      <EmptyState
        variant="no-access"
        headingLevel={2}
        icon={<LockKeyhole aria-hidden="true" />}
        title="This invitation is only for invited guests"
        body={
          session
            ? "This account can't open it. Ask the host to invite your account ID, or sign in with the account they invited."
            : "Sign in with the account that was invited to see it and reply."
        }
        primaryAction={session ? undefined : signIn}
      />
    );
  const document = eventDocumentUrl(url);
  const addresses = [document, new URL("rsvps/", document).href];
  return (
    <section className="ev-panel ev-consent">
      <h1>This invitation is only for invited guests</h1>
      <OpenWithAccount
        url={addresses}
        kind="invitation"
        open={async () => {
          // Both grants start in the click; the browser's user activation covers them together.
          await Promise.all(addresses.map((address) => grant(address)));
          try {
            show(await read());
          } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 401 || status === 403)
              toast.error("The host hasn't invited this account.");
            throw error;
          }
        }}
      />
    </section>
  );
}

function ReadyInvitation({
  event,
  fetch,
  session,
  again,
  onReplied,
  notice,
  focus,
}: {
  event: Invitation;
  again(): Promise<Invitation>;
  fetch: typeof globalThis.fetch;
  session: PodSession | undefined;
  onReplied: ((event: Invitation) => void) | undefined;
  notice: ReactNode;
  focus: boolean;
}) {
  const listed = guestListAvailable(event);
  const replies = useReplies(fetch, event.url, listed);
  const summary = showsGuestList(event) && event.publication === "published";
  const seen = useSeenList(fetch, event.url, summary);
  // Only then is the profile read for a name: elsewhere it would tell a third party that the
  // invitation was opened, and lend a stranger's event that person's name.
  const vouched = inOrganisersPod(event);
  const names = useDisplayNames(vouched && session ? [event.organizer] : [], session);
  const own = session?.webId === event.organizer;
  const [answers, setAnswers] = useState<Answers>();
  useEffect(() => setAnswers(readAnswers(session?.webId, event.url)), [session, event.url]);
  const changed = useMemo(
    () => answers && changeSince(session?.webId, answers, event),
    [answers, session, event],
  );
  const [picked, setPicked] = useState<string>();
  // The picked date, while the event has it; otherwise the one that is on or comes next.
  const [day, date] = useMemo(() => {
    const current = currentDay(event);
    const day = current && picked && dateOn(event, picked) ? picked : current;
    return [day, day ? dateOn(event, day) : undefined];
  }, [event, picked]);
  const repeats = date && repeatText(event);
  const entry = calendarEntry(event);
  return (
    <div className="ev-detail">
      {notice}
      {changed && event.eventStatus === EVENT_STATUS.scheduled && (
        <div className="ev-notice ev-changed" role="status">
          <strong>{changed.title}</strong>
          <span>
            {changed.before && `${changed.before} `}Update your reply if your answer is different
            now.
          </span>
        </div>
      )}
      <EventHeader
        event={date ? onlyOn(event, date) : event}
        focus={focus}
        host={
          vouched
            ? `Hosted by ${own ? "you" : names(event.organizer)}`
            : `From ${hostOf(event.url)}. Says the host is at ${hostOf(event.organizer)}.`
        }
        actions={
          session ? (
            <AddToCalendar session={session} entries={[entry]} />
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                saveBlob(
                  new Blob([entriesICal([entry])], { type: "text/calendar" }),
                  calendarFileName(event.name),
                  "text/calendar",
                ).catch(() => toast.error("Couldn't save the calendar file. Try again."));
              }}
            >
              <CalendarPlus size={16} aria-hidden="true" />
              Add to calendar
            </Button>
          )
        }
      />
      <div className="ev-detail-grid" data-guest>
        <div className="ev-column">
          {event.description && (
            <section className="ev-panel" aria-label="About this event">
              <p className="ev-description">{event.description}</p>
            </section>
          )}
          {day && (
            <EventDates event={event} day={day} onPick={setPicked}>
              <p className="ev-muted">{repeats}. Pick a date to see it and reply.</p>
            </EventDates>
          )}
          {listed && (
            <RepliesPanel
              event={date ? onlyOn(event, date) : event}
              replies={
                day
                  ? {
                      ...replies,
                      state: { ...replies.state, replies: repliesOn(replies.state.replies, day) },
                    }
                  : replies
              }
              date={date && dayText(date.start)}
            />
          )}
          {summary && (
            <SeenGuests
              list={seen}
              date={day && date ? { day, name: dayText(date.start) } : undefined}
            />
          )}
        </div>
        <RsvpPanel
          key={`${event.url}:${session?.webId ?? "anonymous"}`}
          event={event}
          day={day}
          fetch={fetch}
          session={session}
          again={again}
          onReply={(reply) => {
            replies.add(reply);
            setAnswers(readAnswers(session?.webId, event.url));
            onReplied?.(event);
          }}
        />
      </div>
    </div>
  );
}
