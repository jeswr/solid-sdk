// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddToCalendar, downloadCalendar } from "@/apps/calendar/components/add-to-calendar";
import { eventDateRange } from "@/apps/calendar/state/view";
import { OpenWithAccount } from "@/components/open-with-account";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { shortWebId } from "@/lib/profile/display-name";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/pod-session";
import { calendarDate, calendarEntry } from "../lib/calendar";
import { hostOf } from "../lib/format";
import {
  type Answers,
  changeSince,
  dateOn,
  dayText,
  firstDate,
  inOrganisersPod,
  onlyOn,
  readAnswers,
} from "../lib/invitations";
import { calendarFileName } from "../lib/links";
import { sessionGuard } from "../lib/reply-session";
import { useSeenList } from "../state/guest-list";
import { guestSource } from "../state/guest-source";
import { invitedCalendar, type TimeReview } from "../state/own-calendar";
import { useReplies } from "../state/replies";
import { invitationFetch } from "../state/transport";
import { EventDates } from "./event-dates";
import { EventHeader } from "./event-view";
import { SeenGuests } from "./guest-list";
import { RepliesPanel } from "./replies-panel";
import { RsvpPanel } from "./rsvp-panel";
import { TeamDescription } from "./team-consent";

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
  const active = useMemo(() => sessionGuard(session), [session]);
  const source = useMemo(() => guestSource(session, url, fetch), [session, url, fetch]);
  useEffect(() => () => source?.release(), [source]);
  const [state, setState] = useState<State>({ step: "loading" });
  const read = useCallback(
    async () =>
      source
        ? source.read()
        : readInvitation(
            (input, init) => fetch(input, { ...init, cache: "no-store" }),
            eventDocumentUrl(url),
          ),
    [source, fetch, url],
  );
  const show = useCallback(
    (event: Invitation) => {
      if (!active()) return;
      setState({ step: "ready", event });
      onOpened?.(event);
    },
    [onOpened, active],
  );
  /** The event as it is now, never a copy the browser kept. */
  const again = useCallback(async () => {
    const event = await read();
    show(event);
    return event;
  }, [read, show]);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the read
  useEffect(() => {
    let live = true;
    setState({ step: "loading" });
    read().then(
      (event) => live && show(event),
      (error: unknown) => {
        if (!live || !active()) return;
        const status = (error as { status?: number }).status;
        setState({ step: status === 401 || status === 403 ? "denied" : "failed" });
      },
    );
    return () => {
      live = false;
    };
  }, [read, show, attempt, active]);
  if (state.step === "loading") return <LoadingSkeleton preset="list" />;
  if (state.step === "ready")
    return (
      <ReadyInvitation
        event={state.event}
        fetch={fetch}
        session={session}
        check={read}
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
            ? "You don't have access. This account can't open it. Ask the host to invite your account ID, or sign in with the account they invited."
            : "You don't have access. Sign in with the account that was invited to see it and reply."
        }
        primaryAction={session ? undefined : signIn}
      />
    );
  const document = eventDocumentUrl(url);
  const addresses = [document, new URL("rsvps/", document).href];
  return (
    <section className="ev-panel ev-consent">
      <h1>This invitation is only for invited guests</h1>
      <p>You don't have access yet.</p>
      <OpenWithAccount
        url={addresses}
        kind="invitation"
        lasts={source ? "page" : "session"}
        open={async () => {
          try {
            if (source) {
              show(await source.open());
              return;
            }
            // Open ordinary invitations with their original session grants.
            await Promise.all(addresses.map((address) => grant(address)));
            if (!active()) return;
            show(await read());
          } catch (error) {
            if (!active()) return;
            const status = (error as { status?: number }).status;
            if (status === 401 || status === 403)
              toast.error("The host hasn't invited this account.", {
                description: "You don't have access.",
              });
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
  check,
  onReplied,
  notice,
  focus,
}: {
  event: Invitation;
  again(): Promise<Invitation>;
  check(): Promise<Invitation>;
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
  const hosted = event.url.includes("/hosted/events/");
  const vouched = !hosted && inOrganisersPod(event);
  const names = useDisplayNames(vouched && session ? [event.organizer] : [], session);
  const own = session?.webId === event.organizer;
  // Publishing already keeps the person's own events there.
  const calendar = useMemo(
    () => (session && !own ? invitedCalendar(session) : undefined),
    [session, own],
  );
  const active = useMemo(() => sessionGuard(session), [session]);
  const [review, setReview] = useState<TimeReview>();
  const pending = useRef(0);
  const compare = useCallback(
    (reading: Promise<TimeReview | undefined> | undefined) => {
      const mine = ++pending.current;
      setReview(undefined);
      void reading?.then((found) => {
        if (mine === pending.current && active()) setReview(found);
      });
    },
    [active],
  );
  useEffect(() => {
    compare(calendar?.opened(event));
    return () => {
      ++pending.current;
    };
  }, [calendar, event, compare]);
  const [answers, setAnswers] = useState<Answers>();
  useEffect(() => setAnswers(readAnswers(session?.webId, event.url)), [session, event.url]);
  const changed = useMemo(
    () => answers && changeSince(session?.webId, answers, event),
    [answers, session, event],
  );
  const [picked, setPicked] = useState<string>();
  // The picked date, while the event has it; otherwise the one that is on or comes next.
  const date = useMemo(() => {
    const current = firstDate(event);
    return current && picked ? (dateOn(event, picked) ?? current) : current;
  }, [event, picked]);
  const day = date?.day;
  const entry = useMemo(() => calendarEntry(event), [event]);
  return (
    <div className="ev-detail">
      {notice}
      {review && (
        <CalendarTime
          active={active}
          review={review}
          check={check}
          dismiss={() => setReview(undefined)}
        />
      )}
      {changed && event.eventStatus === EVENT_STATUS.scheduled && (
        <div className="ev-notice ev-changed" role="status">
          <strong dir="auto">{changed.title}</strong>
          <span>
            {changed.before && `${changed.before} `}Update your reply if your answer is different
            now.
          </span>
        </div>
      )}
      <EventHeader
        event={event}
        picked={date}
        focus={focus}
        host={
          hosted
            ? event.coHosts?.length
              ? `Hosted by ${own ? "you" : shortWebId(event.organizer)} with ${event.coHosts.map((c) => shortWebId(c)).join(", ")}`
              : `Hosted by ${own ? "you" : shortWebId(event.organizer)}`
            : vouched
              ? `Hosted by ${own ? "you" : names(event.organizer)}`
              : `From ${hostOf(event.url)}. Says the host is at ${hostOf(event.organizer)}.`
        }
        actions={
          entry.unavailable ? null : session ? (
            <AddToCalendar session={session} entries={[entry]} openAt={calendarDate(event, date)} />
          ) : (
            <Button
              variant="outline"
              onClick={() => void downloadCalendar([entry], calendarFileName(event.name))}
            >
              <CalendarPlus size={16} aria-hidden="true" />
              Add to calendar
            </Button>
          )
        }
      />
      <div className="ev-detail-grid" data-guest>
        <div className="ev-column">
          {hosted && session && <TeamDescription event={event} session={session} />}
          {event.description && (
            <section className="ev-panel" aria-label="About this event">
              <p dir="auto" className="ev-description">
                {event.description}
              </p>
            </section>
          )}
          {day && <EventDates event={event} day={day} onPick={setPicked} />}
          {listed && (
            <RepliesPanel
              event={date ? onlyOn(event, date) : event}
              replies={{
                ...replies,
                state: { ...replies.state, replies: repliesOn(replies.state.replies, day) },
              }}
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
          event={event}
          day={day}
          fetch={fetch}
          session={session}
          again={again}
          onReply={(reply, now) => {
            if (!active()) return;
            replies.add(reply);
            setAnswers(readAnswers(session?.webId, event.url));
            // An answer about one date can't decide what happens to all of them in Calendar.
            compare(reply.onDate ? calendar?.opened(now) : calendar?.answered(now, reply.response));
            onReplied?.(now);
          }}
        />
      </div>
    </div>
  );
}

export function CalendarTime({
  active,
  review,
  check,
  dismiss,
}: {
  active(): boolean;
  review: TimeReview;
  check(): Promise<Invitation>;
  dismiss(): void;
}) {
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const changed = "The invitation or your calendar changed. Open the invitation again to check.";
  async function update() {
    if (!active()) return;
    setSaving(true);
    setProblem("");
    try {
      const fresh = await check();
      if (!active()) return;
      const updated = await review.update(fresh);
      if (!active()) return;
      if (updated) setSaved(true);
      else setProblem(changed);
    } catch (error) {
      if (!active()) return;
      const status = (error as { status?: number }).status;
      setProblem(
        status === 403
          ? "You don't have access."
          : status === 412
            ? changed
            : "Couldn't update the time. Try again.",
      );
    } finally {
      if (active()) setSaving(false);
    }
  }
  if (saved)
    return (
      <p className="ev-notice" role="status">
        Time updated in your calendar.
      </p>
    );
  return (
    <section className="ev-notice ev-changed" aria-label="Calendar time">
      <strong>Your calendar has a different time.</strong>
      <span>In your calendar · {eventDateRange(review.before)}</span>
      <span>On the invitation · {eventDateRange(review.after)}</span>
      <span>Only the time will change. Your notes and reminders will stay.</span>
      {problem && <span role="alert">{problem}</span>}
      <div className="ev-actions">
        <Button type="button" disabled={saving} onClick={update}>
          {saving ? "Updating…" : "Update time"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={dismiss}>
          Keep my time
        </Button>
        <Link href={review.href}>Open in Calendar</Link>
      </div>
    </section>
  );
}
