// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  currentDate,
  dayDate,
  dayKey,
  EVENT_STATUS,
  type EventData,
  entities,
  eventDates,
  type Invitation,
  type InviteeData,
  onDate,
  PublicationError,
  readReplies,
  repliesOn,
  summariseRsvps,
} from "@jeswr/solid-events";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Label,
  toast,
} from "@jeswr/suite-ui";
import {
  Ban,
  ClipboardList,
  Copy,
  CopyPlus,
  ExternalLink,
  Link2,
  Mail,
  MailPlus,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  Undo2,
  UserPlus,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { dateLocale } from "@/lib/dates";
import { calendarBlock, calendarDate, calendarEntry } from "../lib/calendar";
import { count, moment, nameList } from "../lib/format";
import { guestListText } from "../lib/guest-list-text";
import { dateOn, planChange, planOf } from "../lib/invitations";
import { changeEmail, guestPage, invitationEmail, noteEmail } from "../lib/links";
import { goingOn, replyOverview } from "../lib/overview";
import { sessionGuard } from "../lib/reply-session";
import { EventDeletionError, explain } from "../state/controller";
import { useEvents } from "../state/events-context";
import { useHostedList } from "../state/guest-list";
import { hostedTime, type TimeReview } from "../state/own-calendar";
import { allRead, useReplies } from "../state/replies";
import { ownEventFetch } from "../state/transport";
import { EventDates, firstDate } from "./event-dates";
import { EventForm, type GuestChanges } from "./event-form";
import { EventHeader } from "./event-view";
import { CalendarTime } from "./guest-invitation";
import { GuestListSwitch } from "./guest-list";
import { GuestsDialog, guestName } from "./guests-dialog";
import { RepliesPanel } from "./replies-panel";
import { RsvpPanel } from "./rsvp-panel";
import {
  afterCancelling,
  copyInviteLink,
  emailGuests,
  sendInvitations,
  tellOfChange,
} from "./send-invitations";
import { TellGuests } from "./tell-guests";

/** A phone or tablet that can hand the link to another app. */
function useShareSheet(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    setAvailable(
      typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches,
    );
  }, []);
  return available;
}
function shareInviteLink(event: Invitation, active: () => boolean) {
  if (!active()) return;
  navigator.share({ title: event.name, url: guestPage(event.url) }).catch((error: unknown) => {
    // Closing the sheet is a choice, not a failure.
    if ((error as { name?: string }).name !== "AbortError") copyInviteLink(event, active);
  });
}
type Confirm = "publish" | "unshare" | "open" | "cancel" | "delete" | "skip";
const longDay = (date: Date) =>
  date
    .toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" })
    .replace(",", "");
/** The counts of an event that repeats every day are worked out this far ahead. */
const DATES_COUNTED = 200;
/** Names that fit under a heading. All of them are in the dialog that changes them. */
const NAMES_SHOWN = 12;

function HostCalendarTime({ event }: { event: Invitation }) {
  const { session, controller } = useEvents();
  const active = useMemo(() => sessionGuard(session), [session]);
  const [review, setReview] = useState<TimeReview>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let current = true;
    void hostedTime(session, event).then(
      (result) => {
        if (current && active()) setReview(result);
      },
      (error) => {
        if (current && active())
          setProblem(
            error?.status === 403
              ? "You don't have access to this calendar."
              : "Couldn't check the time in your calendar.",
          );
      },
    );
    return () => {
      current = false;
    };
  }, [session, event, active]);
  if (problem) return <p role="status">{problem}</p>;
  if (!review) return null;
  return (
    <CalendarTime
      active={active}
      review={review}
      check={() => controller.repository.read(event.url)}
      dismiss={() => setReview(undefined)}
    />
  );
}

export function OrganiserDetail({
  event,
  back,
  focus = false,
  onDuplicate,
  onHostTogether,
  onEditing,
  onDeleted,
}: {
  event: Invitation;
  back?: ReactNode;
  focus?: boolean;
  onHostTogether?: ((event: Invitation) => void) | undefined;
  onDuplicate(event: Invitation, invitees: readonly InviteeData[]): void;
  /** The version whose form is open; undefined once it is closed. */
  onEditing?: ((event: Invitation | undefined) => void) | undefined;
  onDeleted(): void;
}) {
  const { session, controller, saving } = useEvents();
  const active = useMemo(() => sessionGuard(session), [session]);
  const fetch = ownEventFetch(session);
  const draft = event.publication === "draft";
  const cancelled = event.eventStatus === EVENT_STATUS.cancelled;
  const live = !draft && !cancelled;
  // An event that has just been made has no version yet; nothing can be read or changed until then.
  const stored = event.etag !== null;
  const replies = useReplies(fetch, event.url, stored && !draft);
  const [invitees, setInvitees] = useState<InviteeData[]>();
  const [listFailed, setListFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Each reply dialog has its own identity. A late submission belongs to the one it came from.
  const [open, setOpen] = useState<"guests" | { day: string | undefined }>();
  const self = open === "guests" ? undefined : open;
  const closeSelf = () => setOpen((current) => (current === self ? undefined : current));
  // The form keeps the version it opened with, whatever is read meanwhile.
  const [editing, setEditing] = useState<{
    event: Invitation;
    invitees: readonly InviteeData[] | undefined;
  }>();
  useEffect(() => {
    onEditing?.(editing?.event);
    return () => onEditing?.(undefined);
  }, [editing, onEditing]);
  const [confirm, setConfirm] = useState<Confirm>();
  const sheet = useShareSheet();
  // The guest list is its own set of records, so an edit of the event does not change it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per stored event and retry
  useEffect(() => {
    if (!stored) return;
    let live = true;
    setListFailed(false);
    void controller.repository.invitees(event).then(
      (rows) => {
        if (live && active()) setInvitees(rows);
      },
      () => {
        if (live && active()) setListFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [controller, event.url, stored, attempt, active]);
  // A publication that failed part way can leave people able to open what is a draft again.
  const [access, setAccess] = useState<"private" | "shared" | "unknown">("private");
  const settled = saving === 0;
  const hosted = useHostedList(controller, fetch, event, replies, settled);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again after every change
  useEffect(() => {
    if (!stored || !draft || !settled) return;
    let live = true;
    void controller.repository.isShared(event).then(
      (shared) => {
        if (live && active()) setAccess(shared ? "shared" : "private");
      },
      () => {
        if (live && active()) setAccess("unknown");
      },
    );
    return () => {
      live = false;
    };
  }, [controller, event.url, event.etag, stored, draft, settled, active]);
  const guests = invitees ?? [];
  const reachable = guests.filter(({ webId }) => webId);
  const busy = saving > 0 || !stored;
  /** Those with an inbox to write to. */
  const invitable = reachable.filter(({ webId }) => webId !== session.webId).length;
  const answered = new Set(replies.state.replies.map(({ agent }) => agent));
  // Of an event that repeats, the replies are shown for one date: the next, until another is picked.
  const [day, setDay] = useState<string>();
  const [opened] = useState(() => new Date());
  const dates = useMemo(() => {
    const first = firstDate(event, opened);
    if (!first) return undefined;
    const coming = eventDates(event, { from: opened, most: DATES_COUNTED, skipped: true });
    return { first, coming: coming.length ? coming : [first] };
  }, [event, opened]);
  // A day picked before the event moved to others may be none of its dates any more.
  const chosen = useMemo(() => (day ? dateOn(event, day) : undefined), [event, day]);
  const picked = dates && (chosen ?? dates.first);
  const shownEvent = picked ? onDate(event, picked) : event;
  const shownReplies = repliesOn(replies.state.replies, picked?.day);
  const current = summariseRsvps(picked ? replies.state.replies : shownReplies, event);
  const counts = useMemo(
    () =>
      dates && !draft && replies.state.status === "ready"
        ? goingOn(event, replies.state.replies, dates.coming)
        : undefined,
    [event, dates, draft, replies.state.status, replies.state.replies],
  );
  const answeredShown = new Set(shownReplies.map(({ agent }) => agent));
  const waiting = reachable.filter(({ webId }) => !answeredShown.has(webId));

  /** Somebody may have replied through the link who can't be told from here. */
  const unlisted =
    !allRead(replies.state) ||
    replies.state.replies.some(
      ({ agent }) => agent !== session.webId && !guests.some(({ webId }) => webId === agent),
    );
  const others =
    invitees && event.visibility === "link" && unlisted
      ? "Anyone else who replied through the link hasn't been told."
      : undefined;
  const everyone = [...reachable.map(({ webId }) => webId), ...answered];
  // The event before the changes that nobody has been told of, and who was invited since: they
  // never knew anything else.
  const [untold, setUntold] = useState<{ before: Invitation; joined: readonly InviteeData[] }>();
  const joined = new Set(untold?.joined.map(({ webId }) => webId));
  const toTell = reachable.filter(({ webId }) => webId !== session.webId && !joined.has(webId));
  const upNext = currentDate(event);
  const ended = (upNext.endDate ?? upNext.startDate) < new Date();
  /** The picked date is all that is left, so calling it off is cancelling the event. */
  const lastLeft =
    !!picked &&
    !picked.skipped &&
    !eventDates(event, { from: opened, most: 2 }).some((date) => date.day !== picked.day);
  const asking =
    untold &&
    live &&
    settled &&
    !ended &&
    planChange(planOf(untold.before), event) !== undefined &&
    (toTell.length > 0 || (event.visibility === "link" && unlisted));

  /** The question goes, and the page's title takes the keyboard from it. */
  function answeredChange() {
    setUntold(undefined);
    document.querySelector<HTMLElement>(".ev-title")?.focus();
  }
  /** The form waits for this. What it rejects with is explained there. Resolves to what was
   * saved, or to nothing when that has already been explained here. */
  async function save(data: EventData, changes: GuestChanges, opened: Invitation) {
    const reread = () => setAttempt((n) => n + 1);
    let saved: Invitation;
    try {
      saved = await controller.submit(data, changes, opened);
    } catch (error) {
      if (!active()) return;
      reread();
      if (!(error instanceof PublicationError)) throw error;
      // The changes are saved; only sharing them failed, which this page can repeat.
      toast.error(error.message);
      return undefined;
    }
    if (!active()) return;
    if (changes.added.length || changes.removed.length) reread();
    // Until that is read, and if it can't be, nobody who was taken off is written to.
    const removed = new Set<string | undefined>(changes.removed);
    setInvitees((list) => list?.filter(({ webId }) => !webId || !removed.has(webId)));
    if (opened.publication === "published" && saved.publication === "published")
      setUntold((last) => ({
        before: last?.before ?? opened,
        joined: [...(last?.joined ?? []), ...changes.added],
      }));
    if (!changes.send || saved.publication !== "published") return saved;
    // Publishing tells everyone on the list; an edit tells only the people it added.
    void (
      opened.publication === "draft" ? latest(saved, guests) : Promise.resolve(changes.added)
    ).then((people) => {
      if (active()) void sendInvitations(controller, saved, people, session);
    });
    return saved;
  }
  /** The stored guest list, which another tab may have changed before this one published. */
  const latest = (saved: Invitation, otherwise: readonly InviteeData[]) =>
    controller.repository.invitees(saved).catch(() => otherwise);
  async function publish(send: boolean) {
    controller.save({ ...event, publication: "published", modified: new Date() }, [], event);
    await controller.settled();
    if (!active()) return;
    const saved = controller.saved(event.url);
    if (saved?.publication !== "published") return;
    toast.success("Event published");
    if (send) {
      const people = await latest(saved, guests);
      if (active()) await sendInvitations(controller, saved, people, session);
    }
  }
  /** Guests hear of it only when the person ticked that, and only once it is saved. */
  async function cancel(tell: boolean) {
    const told = guests.filter(({ webId }) => webId !== session.webId);
    controller.save(
      { ...event, eventStatus: EVENT_STATUS.cancelled, modified: new Date() },
      [],
      event,
    );
    await controller.settled();
    if (!active()) return;
    const saved = controller.saved(event.url);
    if (saved?.eventStatus !== EVENT_STATUS.cancelled) return;
    await afterCancelling(session, saved, {
      guests: told,
      tell,
      rest: !invitees ? "Your guest list couldn't be loaded, so nobody has been told." : others,
    });
  }
  /** Leaves a date out, or puts it back. The rest of the event stays as it is. */
  async function skip(date: string, off: boolean) {
    const others = (event.skippedDates ?? []).filter((skipped) => dayKey(skipped) !== date);
    const isOff = (from: EventData | undefined) =>
      !!from?.skippedDates?.some((skipped) => dayKey(skipped) === date);
    controller.save(
      { ...event, skippedDates: off ? [...others, dayDate(date)] : others, modified: new Date() },
      [],
      event,
    );
    // It stays picked, though it may no longer be the next one.
    setDay(date);
    await controller.settled();
    if (!active()) return;
    const saved = controller.saved(event.url);
    if (!saved || isOff(saved) !== off) return;
    if (live && saved.publication === "published")
      setUntold((last) => last ?? { before: event, joined: [] });
    const name = picked ? longDay(picked.start) : date;
    toast.success(off ? `${name} is called off` : `${name} is on again`, {
      ...(live &&
        everyone.some((webId) => webId && webId !== session.webId) && {
          duration: 10_000,
          description: "Your guests haven't been told.",
          action: {
            label: "Write to guests",
            onClick: () =>
              void emailGuests(session, everyone, (to) => changeEmail(event, saved, page(), to)),
          },
        }),
    });
  }
  /** A draft nobody has replied to can be put back exactly, so it goes at once. Replies can't be:
   * their authors wrote them. Then, or when that isn't certain, the person is asked first. */
  async function removeEvent() {
    if (!draft) return setConfirm("delete");
    let guestList: InviteeData[];
    try {
      const { total } = await readReplies(fetch, event.url);
      if (!active()) return;
      if (total !== 0) return setConfirm("delete");
      guestList = await controller.guestsToKeep(event);
    } catch {
      if (active()) setConfirm("delete");
      return;
    }
    if (!active()) return;
    let failure: unknown;
    const gone = await controller.remove(event, guestList, (error) => {
      failure = error;
    });
    if (!active()) return;
    // Offered again after a failure, for as long as putting it back hasn't worked.
    const undo = {
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: () => {
          if (!active()) return;
          void controller.restore(event, guestList).then((restored) => {
            if (!active()) return;
            if (restored) toast.success(`'${event.name}' is back`);
            else
              toast.error(
                `Couldn't bring back '${event.name}'. Check your connection, then try Undo again.`,
                undo,
              );
          });
        },
      },
    };
    if (!gone) {
      // Only the answer may have been lost: then it is gone, and can still be put back.
      await controller.refresh();
      if (!active()) return;
      if (controller.saved(event.url)) {
        setAttempt((n) => n + 1);
        // Its guest list may have gone already, so Undo is offered for what is left too.
        if (failure instanceof EventDeletionError)
          toast.error(`${failure.message} Undo keeps it, with all its guests.`, undo);
        else toast.error(explain(failure));
        return;
      }
    }
    toast.success(`Deleted '${event.name}'`, undo);
    onDeleted();
  }
  function copyGuestList() {
    const summary = summariseRsvps(shownReplies, {
      ...shownEvent,
      url: entities.Event.subject(event.url),
    });
    const complete = allRead(replies.state) && !!invitees && !summary.invalid;
    navigator.clipboard
      .writeText(guestListText(shownEvent, replyOverview(summary, guests, complete), complete))
      .then(
        () =>
          active() &&
          toast.success(
            picked ? `Guest list for ${longDay(picked.start)} copied` : "Guest list copied",
          ),
        () =>
          active() &&
          toast.error("Couldn't copy the guest list. Allow this site to use the clipboard."),
      );
  }
  const page = () => guestPage(event.url);
  const act: Record<Confirm, (tell: boolean) => void> = {
    publish: () => void publish(event.visibility === "invitees" || invitable > 0),
    unshare: () =>
      void controller.unshare(event).then((done) => {
        if (done && active()) toast.success("The event is a private draft again");
      }),
    open: () =>
      void controller.openToLink(event).then((done) => {
        if (done && active())
          toast.success("Anyone with the link can open it now", {
            action: { label: "Copy link", onClick: () => copyInviteLink(event, active) },
          });
      }),
    cancel: (tell) => void cancel(tell),
    skip: () => picked && void skip(picked.day, true),
    delete: () =>
      void controller.remove(event, guests).then((done) => {
        if (!done || !active()) return;
        toast.success(`Deleted '${event.name}'`);
        onDeleted();
      }),
  };
  const primary = draft ? (
    <Button
      disabled={busy || (!invitees && (event.visibility === "invitees" || !listFailed))}
      onClick={() => setConfirm("publish")}
    >
      <Send size={16} aria-hidden="true" />
      Publish
    </Button>
  ) : cancelled ? null : event.visibility === "invitees" ? (
    <Button disabled={busy || !invitees} onClick={() => setOpen("guests")}>
      <UserPlus size={16} aria-hidden="true" />
      Invite people
    </Button>
  ) : sheet ? (
    <Button disabled={busy} onClick={() => shareInviteLink(event, active)}>
      <Share2 size={16} aria-hidden="true" />
      Share invite link
    </Button>
  ) : (
    <Button disabled={busy} onClick={() => copyInviteLink(event, active)}>
      <Copy size={16} aria-hidden="true" />
      Copy invite link
    </Button>
  );
  return (
    <div className="ev-detail">
      {back}
      {live && stored && !saving && (
        <HostCalendarTime key={JSON.stringify([event.url, event.etag])} event={event} />
      )}
      <EventHeader
        event={event}
        picked={picked?.skipped ? undefined : picked}
        own
        focus={focus}
        actions={
          <>
            {primary}
            {!cancelled && (
              <Button
                variant="outline"
                disabled={busy || (!invitees && !listFailed)}
                onClick={() => setEditing({ event, invitees })}
              >
                <Pencil size={16} aria-hidden="true" />
                Edit
              </Button>
            )}
            {live && !calendarBlock(event) && (
              <AddToCalendar
                session={session}
                entries={[calendarEntry(event)]}
                openAt={calendarDate(event, picked)}
              />
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={busy} aria-label="More actions">
                  <MoreHorizontal size={16} aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {live && (
                  <>
                    {(event.visibility === "invitees" || sheet) && (
                      <DropdownMenuItem onSelect={() => copyInviteLink(event, active)}>
                        <Copy aria-hidden="true" />
                        Copy invite link
                      </DropdownMenuItem>
                    )}
                    {event.visibility === "invitees" && sheet && (
                      <DropdownMenuItem onSelect={() => shareInviteLink(event, active)}>
                        <Share2 aria-hidden="true" />
                        Share invite link
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem asChild>
                      <a
                        className="ev-menu-link"
                        href={invitationEmail(event, guestPage(event.url))}
                      >
                        <Mail aria-hidden="true" />
                        Email invitation
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <a
                        className="ev-menu-link"
                        href={guestPage(event.url)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink aria-hidden="true" />
                        See what guests see
                      </a>
                    </DropdownMenuItem>
                    {event.visibility === "invitees" && (
                      <DropdownMenuItem onSelect={() => setConfirm("open")}>
                        <Link2 aria-hidden="true" />
                        Let anyone with the link open it
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                  </>
                )}
                {!cancelled && (event.visibility === "link" || draft) && (
                  <DropdownMenuItem disabled={!invitees} onSelect={() => setOpen("guests")}>
                    <UserPlus aria-hidden="true" />
                    {draft ? "Choose guests" : "Invite people"}
                  </DropdownMenuItem>
                )}
                {live && reachable.length > 0 && (
                  <DropdownMenuItem
                    onSelect={() => void sendInvitations(controller, event, guests, session)}
                  >
                    <Send aria-hidden="true" />
                    Send to guests' inboxes
                  </DropdownMenuItem>
                )}
                {live && everyone.some((webId) => webId && webId !== session.webId) && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void emailGuests(session, everyone, (to) => noteEmail(event, page(), to))
                    }
                  >
                    <MailPlus aria-hidden="true" />
                    Write to guests
                  </DropdownMenuItem>
                )}
                {!draft && (
                  <DropdownMenuItem
                    disabled={replies.state.status !== "ready"}
                    onSelect={copyGuestList}
                  >
                    <ClipboardList aria-hidden="true" />
                    Copy guest list
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={!invitees && !listFailed}
                  onSelect={() => onDuplicate(event, guests)}
                >
                  <CopyPlus aria-hidden="true" />
                  Duplicate
                </DropdownMenuItem>
                {onHostTogether && (
                  <DropdownMenuItem onSelect={() => onHostTogether(event)}>
                    <CopyPlus aria-hidden="true" />
                    Copy details to host together
                  </DropdownMenuItem>
                )}
                {live && (
                  <>
                    <DropdownMenuItem
                      title="Gives your guests access again, for example after publishing failed part way"
                      onSelect={() =>
                        void controller.reshare(event).then((shared) => {
                          if (shared && active())
                            toast.success("Your guests' access is up to date");
                        })
                      }
                    >
                      <RefreshCw aria-hidden="true" />
                      Repair guest access
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setConfirm("unshare")}>
                      <Undo2 aria-hidden="true" />
                      Stop sharing
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setConfirm("cancel")}>
                      <Ban aria-hidden="true" />
                      Cancel event
                    </DropdownMenuItem>
                  </>
                )}
                {!live && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => void removeEvent()}>
                      <Trash2 aria-hidden="true" />
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <p role="status" className="sr-only">
        {asking ? "Your guests haven't been told about the change. You can tell them here." : ""}
      </p>
      {asking && (
        <TellGuests
          event={event}
          before={untold.before}
          guests={toTell}
          onTell={async () => {
            await tellOfChange(session, {
              event,
              before: untold.before,
              guests: toTell,
              rest: others,
            });
            if (active()) answeredChange();
          }}
          onEmail={() =>
            void emailGuests(session, everyone, (to) =>
              changeEmail(untold.before, event, page(), to),
            )
          }
          onDismiss={answeredChange}
        />
      )}
      <div className="ev-detail-grid">
        <div className="ev-column">
          {picked && (
            <EventDates event={event} day={picked.day} onPick={setDay} counts={counts} now={opened}>
              {!cancelled && (picked.end ?? picked.start) >= opened && (
                <div className="ev-dates-act">
                  {picked.skipped ? (
                    <>
                      <p>{longDay(picked.start)} is called off.</p>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void skip(picked.day, false)}
                      >
                        <Undo2 size={16} aria-hidden="true" />
                        Bring it back
                      </Button>
                    </>
                  ) : lastLeft ? (
                    <>
                      <p>{`${longDay(picked.start)} is the only date left.${live ? " If it's off, cancel the event." : ""}`}</p>
                      {live && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => setConfirm("cancel")}
                        >
                          <Ban size={16} aria-hidden="true" />
                          Cancel event
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setConfirm("skip")}
                    >
                      <Ban size={16} aria-hidden="true" />
                      Call off this date
                    </Button>
                  )}
                </div>
              )}
            </EventDates>
          )}
          {draft ? (
            <section className="ev-panel" aria-labelledby="ev-draft-title">
              <h2 id="ev-draft-title">
                {access === "private"
                  ? "Only you can see this"
                  : access === "shared"
                    ? "Some people may still be able to open this"
                    : "This is a draft"}
              </h2>
              {access === "shared" && (
                <>
                  <p>
                    It's a draft, but the last time it was shared, access couldn't be taken away
                    again.
                  </p>
                  <Button
                    className="ev-withdraw"
                    disabled={busy}
                    onClick={() =>
                      void controller.unshare(event).then((done) => {
                        if (done && active()) toast.success("Only you can open it now");
                      })
                    }
                  >
                    Withdraw access
                  </Button>
                </>
              )}
              {access === "unknown" && (
                <p>Couldn't check whether anyone else can open it. Reload to check again.</p>
              )}
              <p className="ev-muted">
                {event.visibility === "link"
                  ? "Publish it to get a link you can share."
                  : !invitees
                    ? "Publish it to let your guests open it and reply."
                    : guests.length
                      ? `Publish it to let ${guests.length === 1 ? "your guest" : `your ${guests.length} guests`} open it and reply.`
                      : "Choose your guests, then publish it so that they can open it and reply."}
              </p>
            </section>
          ) : (
            <RepliesPanel
              event={shownEvent}
              replies={{ ...replies, state: { ...replies.state, replies: shownReplies } }}
              invitees={guests}
              organiser
              date={picked && longDay(picked.start)}
              onRemove={(reply) =>
                void controller.repository.removeReply(event, reply.url).then(
                  () => {
                    if (!active()) return;
                    replies.remove(reply);
                    toast.success("Reply deleted");
                  },
                  () => {
                    if (!active()) return;
                    toast.error("Couldn't confirm that the reply was deleted. Try again.");
                    replies.reload();
                  },
                )
              }
              actions={
                live && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setOpen({ day: picked?.day })}
                  >
                    Add yourself
                  </Button>
                )
              }
              waitingAction={
                live && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void sendInvitations(controller, event, waiting, session)}
                  >
                    Remind them
                  </Button>
                )
              }
            >
              {event.visibility === "link" && (live || event.guestListVisible) && (
                <GuestListSwitch
                  shown={event.guestListVisible}
                  list={hosted}
                  answered={current.latest.length + current.unverified.length}
                  disabled={busy}
                  onShow={() =>
                    void controller.showGuests(event, true).then((done) => {
                      if (done && active()) toast.success("Guests can see who's coming");
                    })
                  }
                  onHide={() =>
                    void controller.showGuests(event, false).then((done) => {
                      if (done && active()) toast.success("The list is hidden from guests again");
                    })
                  }
                />
              )}
            </RepliesPanel>
          )}
        </div>
        <div className="ev-column">
          <section className="ev-panel" aria-labelledby="ev-about-title">
            <h2 id="ev-about-title">Details</h2>
            {event.description && (
              <p dir="auto" className="ev-description">
                {event.description}
              </p>
            )}
            <dl className="ev-about">
              <div>
                <dt>Who can open it</dt>
                <dd>
                  {draft
                    ? `Only you, until you publish it. Then ${event.visibility === "link" ? "anyone with the link" : "your guests"}.`
                    : event.visibility === "link"
                      ? "Anyone with the link"
                      : "Only the people you invited"}
                  {live && event.visibility === "invitees" && (
                    <Button
                      variant="link"
                      size="sm"
                      disabled={busy}
                      aria-label="Change who can open it"
                      onClick={() => setConfirm("open")}
                    >
                      Change
                    </Button>
                  )}
                </dd>
              </div>
              {(event.visibility === "invitees" || draft) && (
                <div>
                  <dt>{`Guests see ${event.visibility === "link" ? "who's coming" : "each other's replies"}`}</dt>
                  <dd>{event.guestListVisible ? "Yes" : "No"}</dd>
                </div>
              )}
              {shownEvent.rsvpDeadline && (
                <div>
                  <dt>Reply by</dt>
                  <dd>{moment(shownEvent.rsvpDeadline)}</dd>
                </div>
              )}
              {event.capacity !== undefined && (
                <div>
                  <dt>Places</dt>
                  <dd>{event.capacity}</dd>
                </div>
              )}
            </dl>
          </section>
          {(event.visibility === "invitees" || guests.length > 0 || listFailed) && (
            <section className="ev-panel" aria-labelledby="ev-invited-panel">
              <div className="ev-panel-heading">
                <h2 id="ev-invited-panel">
                  {guests.length ? `${count(guests.length, "person", "people")} invited` : "Guests"}
                </h2>
                {listFailed ? (
                  <Button variant="ghost" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </Button>
                ) : (
                  !cancelled && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || !invitees}
                      onClick={() => setOpen("guests")}
                    >
                      {guests.length ? "Change" : "Choose guests"}
                    </Button>
                  )
                )}
              </div>
              <p className={guests.length ? undefined : "ev-muted"}>
                {guests.length
                  ? nameList(guests.map(guestName), NAMES_SHOWN)
                  : invitees
                    ? "Nobody is invited yet."
                    : listFailed
                      ? "Couldn't load the guest list."
                      : "Loading…"}
              </p>
            </section>
          )}
        </div>
      </div>
      {editing && (
        <EventForm
          session={session}
          onClose={() => setEditing(undefined)}
          existing={editing.event}
          invitees={editing.invitees}
          onSave={(data, changes) => save(data, changes, editing.event)}
        />
      )}
      {open === "guests" && (
        <GuestsDialog
          event={event}
          invitees={guests}
          onChange={(list) => {
            const before = new Set(guests.map(({ webId }) => webId));
            const joined = list.filter(({ webId }) => !before.has(webId));
            setInvitees(list);
            setUntold((last) => last && { ...last, joined: [...last.joined, ...joined] });
          }}
          onClose={() => setOpen(undefined)}
        />
      )}
      <Dialog open={!!self} onOpenChange={(value) => !value && closeSelf()}>
        <DialogContent className="ev-dialog">
          <DialogHeader>
            <DialogTitle>Your own reply</DialogTitle>
            <DialogDescription>
              Counts you and anyone you're bringing among the people going.
            </DialogDescription>
          </DialogHeader>
          <RsvpPanel
            event={event}
            day={self?.day}
            fetch={fetch}
            session={session}
            own
            onReply={(reply) => {
              if (!active()) return;
              replies.add(reply);
              closeSelf();
            }}
          />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        event={event}
        date={picked && longDay(picked.start)}
        guests={guests.length}
        reachable={invitable}
        action={confirm}
        onClose={() => setConfirm(undefined)}
        onConfirm={(action, tell) => {
          setConfirm(undefined);
          act[action](tell);
        }}
      />
    </div>
  );
}

function ConfirmDialog({
  event,
  date,
  guests,
  reachable,
  action,
  onClose,
  onConfirm,
}: {
  event: Invitation;
  /** The date picked, in words. */
  date?: string | undefined;
  guests: number;
  /** How many of them have an account, whose inbox can be written to. */
  reachable: number;
  action: Confirm | undefined;
  onClose(): void;
  onConfirm(action: Confirm, tell: boolean): void;
}) {
  const link = event.visibility === "link";
  const text: Record<Confirm, { title: string; body: string; keep: string; go: string }> = {
    publish: {
      title: `Publish ${event.name}?`,
      body: link
        ? `Anyone with the link will be able to open it and reply.${reachable ? ` The invitation also goes to the Solid ${reachable === 1 ? "inbox" : "inboxes"} of the ${count(reachable, "guest")} you added.` : ""}`
        : guests
          ? `${count(guests, "guest")} will be able to open it and reply, and the invitation goes to their Solid ${guests === 1 ? "inbox" : "inboxes"}.`
          : "Nobody is invited yet, so only you will be able to open it. You can invite people afterwards.",
      keep: "Not yet",
      go: "Publish",
    },
    unshare: {
      title: `Stop sharing ${event.name}?`,
      body: "Your guests can no longer open it, and it becomes a draft that only you can see. Their replies are kept.",
      keep: "Keep sharing",
      go: "Stop sharing",
    },
    open: {
      title: `Let anyone with the link open ${event.name}?`,
      body: `Whoever has the link will be able to open it and reply, without an account.${event.guestListVisible ? " Guests will no longer see each other's replies." : ""}`,
      keep: "Keep it to guests",
      go: "Let anyone open it",
    },
    cancel: {
      title: `Cancel ${event.name}?`,
      body: `Guests who open it will see that it's cancelled, and nobody can reply any more. This can't be undone.${reachable ? "" : " Guests aren't told automatically."}`,
      keep: "Keep event",
      go: "Cancel event",
    },
    skip: {
      title: `Call off ${date}?`,
      body:
        event.publication === "draft"
          ? "Guests will see it crossed out once you publish the event. The other dates stay as they are, and you can bring it back."
          : "Guests who open the event will see this date crossed out and called off. The other dates stay as they are, and you can bring it back. Guests aren't told automatically.",
      keep: "Keep this date",
      go: "Call it off",
    },
    delete: {
      title: `Delete ${event.name}?`,
      body: "The event, its guest list and its replies are deleted from your pod. This can't be undone.",
      keep: "Keep it",
      go: "Delete",
    },
  };
  const confirmed = useRef(false);
  // Keeps its words while it closes.
  const [last, setLast] = useState<Confirm>("publish");
  useEffect(() => {
    if (!action) return;
    setLast(action);
    // Never ticked for the person: a message goes to somebody only when they asked for it.
    setTell(false);
    confirmed.current = false;
  }, [action]);
  const [tell, setTell] = useState(false);
  const { title, body, keep, go } = text[action ?? last];
  return (
    <AlertDialog open={!!action} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent
        onCloseAutoFocus={(focus) => {
          if (!confirmed.current) return;
          // The menu item that opened this may be gone, so the page's title takes the keyboard.
          const title = document.querySelector<HTMLElement>(".ev-title");
          if (!title) return;
          focus.preventDefault();
          title.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {(action ?? last) === "cancel" && reachable > 0 && (
          <Label className="ev-check">
            <input
              type="checkbox"
              checked={tell}
              onChange={(change) => setTell(change.target.checked)}
            />
            {`Tell ${count(reachable, "guest")} in their Solid ${reachable === 1 ? "inbox" : "inboxes"}`}
          </Label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{keep}</AlertDialogCancel>
          <AlertDialogAction
            variant={
              (action ?? last) === "publish" || (action ?? last) === "open"
                ? "default"
                : "destructive"
            }
            onClick={() => {
              confirmed.current = true;
              if (action) onConfirm(action, tell);
            }}
          >
            {go}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
