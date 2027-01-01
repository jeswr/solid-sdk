// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
"use client";
import { type Invitation, PublicationError } from "@jeswr/solid-events";
import { Button, EmptyState, ErrorState, LoadingSkeleton, Toaster, toast } from "@jeswr/suite-ui";
import {
  ArrowLeft,
  CalendarDays,
  CalendarX2,
  FilePenLine,
  History,
  Mail,
  Plus,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { CreateButton } from "@/components/create-button";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { count } from "../lib/format";
import { duplicateOf, filterInvitations, filterOf } from "../lib/forms";
import type { InvitedRow } from "../lib/invitations";
import { type FormGuest, forgetForm, type KeptForm, keepForm, keptForm } from "../lib/kept-form";
import {
  type EventsView,
  eventsHref,
  type Place,
  readNewEvent,
  readPlace,
  VIEWS,
} from "../lib/links";
import { sessionGuard } from "../lib/reply-session";
import { EventsProvider, useEvents } from "../state/events-context";
import { useInvited } from "../state/invited";
import { ownEventFetch } from "../state/transport";
import { CoHostPage } from "./co-host-page";
import { HostDetail } from "./co-hosts";
import { EventCard, InvitedCard } from "./event-cards";
import { OrganiserDetail } from "./event-detail";
import { EventForm } from "./event-form";
import { GuestInvitation } from "./guest-invitation";
import { HostedCard, HostingLink, hostingLists } from "./hosting-cards";
import {
  HostedDraft,
  HostingListError,
  invitationOf,
  useHostingWorkspace,
} from "./hosting-workspace";
import { Opening } from "./opening";
import { sendInvitations } from "./send-invitations";
import "./events.css";

const EMPTY: Record<EventsView, { title: string; body: string }> = {
  upcoming: {
    title: "No upcoming events",
    body: "Create an event, then invite people by name or share a link.",
  },
  invited: {
    title: "No invitations",
    body: "Invitations sent to your Solid inbox appear here. One sent as a link opens when you follow it, and stays here once you reply.",
  },
  past: { title: "No past events", body: "Events you organised move here once they are over." },
  drafts: { title: "No drafts", body: "Save an event as a draft to finish it later." },
  cancelled: { title: "No cancelled events", body: "Events you call off are kept here." },
};

const ICONS = {
  upcoming: CalendarDays,
  invited: Mail,
  past: History,
  drafts: FilePenLine,
  cancelled: CalendarX2,
} satisfies Record<EventsView, unknown>;
/** The lists, with how many events each holds once that is known. */
function Views({
  place,
  counts,
  className,
}: {
  place: EventsView;
  counts: Record<EventsView, number> | undefined;
  className: string;
}) {
  return (
    <nav aria-label="Event lists" className={className}>
      {VIEWS.map(({ view, label }) => {
        const Icon = ICONS[view];
        return (
          <Button key={view} variant={view === place ? "secondary" : "ghost"} asChild>
            <Link href={eventsHref({ view })} aria-current={view === place ? "page" : undefined}>
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
              {!!counts?.[view] && <span className="ev-count">{counts[view]}</span>}
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}

function EventsWorkspace() {
  const { session, controller, events, loading, error, saving } = useEvents();
  const query = useSearchParams();
  const router = useRouter();
  const place = readPlace(query);
  const offer = query.get("cohost") || undefined;
  const work = useHostingWorkspace(session, !loading);
  const [together, setTogether] = useState<Invitation | true>();
  const hosted = work.rows.find((c) => c.url === place.event);
  const [creating, setCreating] = useState<{
    /** The new event's own for as long as its form is open, so that saving it again after a lost
     * answer never makes a second one. */
    id: string;
    template?: KeptForm["template"];
    schedule?: KeptForm["schedule"];
    invitees?: readonly FormGuest[];
    /** Whether it is one that was being written before the page was loaded again. */
    kept?: boolean;
    send?: boolean;
    toEmail?: KeptForm["toEmail"];
    /** Whether it copies another event, which can be done again after a reload. */
    copy?: boolean;
  }>();
  const create = (from: Omit<NonNullable<typeof creating>, "id"> = {}) =>
    setCreating({ ...from, id: crypto.randomUUID() });
  // Closing a busy form stops waiting. Keep its draft until the write succeeds, without
  // letting a second form change that same event while the first is still on its way.
  const submitting = useRef(new Set<string>());
  /** What was being written, unless that is done: the page can be loaded again while it is being
   * published. */
  const unfinished = () =>
    keptForm(session.webId, (id) => {
      if (submitting.current.has(id)) return false;
      const made = controller.addressOf(id);
      const found = events.find(({ url }) => url === made);
      if (found?.etag) forgetForm(session.webId, id);
      return !found;
    });
  const createNew = () => {
    const kept = unfinished();
    if (kept) setCreating({ ...kept, kept: !kept.untouched });
    else create();
  };
  // A link can ask for a new event with its details, as Calendar does to invite people. The address
  // loses them once they are in the form, so that a reload or Back doesn't start another.
  const wanted = useRef(readNewEvent(query));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the events are known
  useEffect(() => {
    const template = wanted.current;
    if (!template || loading) return;
    wanted.current = undefined;
    router.replace(eventsHref({ view: "upcoming" }));
    const kept = unfinished();
    // One that another link filled in, and nobody wrote in, can be had again from that link.
    if (kept && !kept.untouched) {
      setCreating({ ...kept, kept: true });
      toast("You were still writing this event. Save or discard it, then start the new one again.");
    } else {
      const id = crypto.randomUUID();
      keepForm(session.webId, { id, template, invitees: [], untouched: true });
      setCreating({ template, id });
    }
  }, [loading, router, session]);
  /** The form that is open now is done with. Another may have been started since. */
  const forget = () => {
    if (creating) forgetForm(session.webId, creating.id);
  };
  const [offline, setOffline] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const online = () => setOffline(!navigator.onLine);
    online();
    window.addEventListener("online", online);
    window.addEventListener("offline", online);
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", online);
      clearInterval(timer);
    };
  }, []);
  const inbox = useInvited(session, !loading, now);
  const fetch = ownEventFetch(session);
  const go = useCallback((next: Place) => router.push(eventsHref(next)), [router]);
  // An event that is deleted elsewhere while it is being edited stays until its form is closed.
  const [editing, setEditing] = useState<Invitation>();
  const event = place.event
    ? (events.find((row) => row.url === place.event) ??
      (editing?.url === place.event ? editing : undefined))
    : undefined;
  const all = [...events, ...work.rows.map(invitationOf)];
  const { saved, offers, guests } = hostingLists(work, inbox.offers ?? [], inbox.rows);
  const selected = hosted
    ? filterOf(invitationOf(hosted), now)
    : offer
      ? saved.some((c) => c.brief === offer)
        ? "upcoming"
        : "invited"
      : place.view;
  const invited = { ...inbox, rows: guests };
  const lists = {
    upcoming: filterInvitations(all, "upcoming", now),
    past: filterInvitations(all, "past", now),
    drafts: filterInvitations(all, "drafts", now),
    cancelled: filterInvitations(all, "cancelled", now),
  };
  const counts = loading
    ? undefined
    : {
        upcoming: lists.upcoming.length + saved.length,
        invited: invited.rows.length + offers.length,
        past: lists.past.length,
        drafts: lists.drafts.length,
        cancelled: lists.cancelled.length,
      };
  const waiting = invited.rows.filter((row) => !row.response && !row.over).length;
  const changed = invited.rows.filter((row) => row.response && row.news && !row.over).length;
  const open = offer ?? place.invitation ?? place.event;
  // Opening moves focus to the event's title, and Back returns it to the card it came from.
  const last = useRef(open);
  const arrived = useRef(false);
  if (open && last.current !== open) arrived.current = true;
  useEffect(() => {
    const from = last.current;
    last.current = open;
    if (!from || open) return;
    document.querySelector<HTMLElement>(`[data-event="${CSS.escape(from)}"]`)?.focus();
  }, [open]);
  const back = (view: EventsView, label: string) => (
    <Button variant="ghost" size="sm" asChild className="ev-back">
      <Link href={eventsHref({ view })}>
        <ArrowLeft size={16} aria-hidden="true" />
        {label}
      </Link>
    </Button>
  );
  const labelOf = (view: EventsView) => VIEWS.find((row) => row.view === view)?.label ?? "Events";
  const hide = (row: InvitedRow) => {
    invited.hide(row, true);
    toast(`${row.known?.name ?? "Invitation"} removed from this list`, {
      action: { label: "Undo", onClick: () => invited.hide(row, false) },
    });
  };
  return (
    <AppFrame
      app="events"
      sidebar={
        <div className="ev-sidebar">
          <CreateButton label="New event" place="sidebar" onClick={createNew} />
          <Views place={selected} counts={counts} className="ev-links" />
        </div>
      }
    >
      <div className={open ? "ev-page" : "ev-page ev-list"}>
        {offline && session.mode !== "demo" && (
          <p className="ev-notice" role="status">
            You're offline. Reconnect before you make changes.
          </p>
        )}
        <p className="ev-saving" role="status">
          {saving > 0 ? "Saving…" : ""}
        </p>
        {offer ? (
          <>
            {back(selected, labelOf(selected))}
            <CoHostPage
              key={offer}
              session={session}
              work={work}
              url={offer}
              sender={
                saved.find((c) => c.brief === offer)?.owner ??
                offers.find((c) => c.url === offer)?.sender
              }
              hide={() => invited.hide({ url: offer, known: undefined }, true)}
            />
          </>
        ) : place.invitation ? (
          <>
            {back("invited", "Invited")}
            <GuestInvitation
              key={place.invitation}
              url={place.invitation}
              session={session}
              onOpened={invited.opened}
              onReplied={invited.replied}
              focus={arrived.current}
            />
          </>
        ) : hosted && work.account ? (
          <HostDetail
            key={hosted.url}
            card={hosted}
            session={session}
            work={work}
            account={work.account}
            back={back(selected, labelOf(selected))}
            copy={setTogether}
            deleted={() => router.replace(eventsHref({ view: selected }))}
          />
        ) : event ? (
          <OrganiserDetail
            key={event.url}
            event={event}
            back={back(filterOf(event, now), labelOf(filterOf(event, now)))}
            focus={arrived.current}
            onDuplicate={(source, invitees) =>
              create({ template: duplicateOf(source, now), invitees, copy: true })
            }
            onHostTogether={
              work.account
                ? (source) => {
                    setTogether(source);
                    go({ view: place.view });
                  }
                : undefined
            }
            onEditing={setEditing}
            onDeleted={() => router.replace(eventsHref({ view: place.view }))}
          />
        ) : place.event ? (
          loading || work.loading ? (
            <LoadingSkeleton preset="list" />
          ) : work.failed.includes(place.event) ||
            work.emptyFolders.includes(place.event) ||
            work.failed.includes("") ? (
            <HostingListError work={work} />
          ) : (
            <EmptyState
              variant="no-access"
              headingLevel={2}
              title="This event isn't in your pod"
              body="It may have been deleted, or it belongs to another account."
              primaryAction={
                <Button asChild>
                  <Link href={eventsHref({ view: place.view })}>See your events</Link>
                </Button>
              }
            />
          )
        ) : (
          <>
            <Views place={place.view} counts={counts} className="ev-tabs" />
            <div className="ev-list-heading">
              <AppHeading>{VIEWS.find(({ view }) => view === place.view)?.heading}</AppHeading>
              <div className="ev-actions">
                {work.account && (place.view === "upcoming" || place.view === "drafts") && (
                  <Button variant="outline" onClick={() => setTogether(true)}>
                    <UsersRound size={16} aria-hidden="true" />
                    Host together
                  </Button>
                )}
                {/* For a window too narrow for the sidebar, or with it closed. */}
                <Button className="ev-new suite-in-sidebar" onClick={createNew}>
                  <Plus size={16} aria-hidden="true" />
                  New event
                </Button>
              </div>
            </div>
            <HostingListError work={work} />
            {place.view === "upcoming" && offers.length > 0 && (
              <p className="ev-notice">
                <Link href={eventsHref({ view: "invited" })}>
                  {count(offers.length, "invitation", "invitations")} to co-host
                </Link>
              </p>
            )}
            {place.view === "upcoming" && waiting > 0 && (
              <p className="ev-notice">
                <Link href={eventsHref({ view: "invited" })}>
                  {count(waiting, "invitation is", "invitations are")} waiting for your reply
                </Link>
              </p>
            )}
            {place.view === "upcoming" && changed > 0 && (
              <p className="ev-notice">
                <Link href={eventsHref({ view: "invited" })}>
                  {count(changed, "event", "events")} you replied to may have changed
                </Link>
              </p>
            )}
            {place.view === "invited" ? (
              <InvitedList
                invited={invited}
                loading={loading}
                now={now}
                onHide={hide}
                offers={offers.map(({ url, sender }) => (
                  <HostingLink
                    key={url}
                    url={url}
                    sender={sender}
                    work={work}
                    now={now}
                    hide={() => {
                      const row = { url, known: undefined };
                      invited.hide(row, true);
                      toast("Co-host invitation hidden", {
                        action: { label: "Undo", onClick: () => invited.hide(row, false) },
                      });
                    }}
                  />
                ))}
              />
            ) : (
              <>
                {error && (
                  <ErrorState
                    error="unreachable"
                    actions={{ retry: () => void controller.refresh() }}
                  >
                    <p>Events that were already loaded are still shown.</p>
                  </ErrorState>
                )}
                {loading ? (
                  <LoadingSkeleton preset="list" />
                ) : lists[place.view].length || (place.view === "upcoming" && saved.length) ? (
                  <div className="ev-cards">
                    {place.view === "upcoming" &&
                      saved.map((c) => (
                        <HostingLink
                          key={c.brief}
                          url={c.brief}
                          sender={c.owner}
                          work={work}
                          now={now}
                        />
                      ))}
                    {lists[place.view].map((row) => {
                      const card = work.rows.find((c) => c.url === row.url);
                      return card ? (
                        <HostedCard
                          key={row.url}
                          card={card}
                          now={now}
                          href={eventsHref({ view: place.view, event: card.url })}
                        />
                      ) : (
                        <EventCard
                          key={row.url}
                          event={row}
                          fetch={fetch}
                          controller={controller}
                          now={now}
                          href={eventsHref({ view: place.view, event: row.url })}
                        />
                      );
                    })}
                  </div>
                ) : work.loading ? (
                  <LoadingSkeleton preset="list" />
                ) : (
                  !error && (
                    <EmptyState
                      {...EMPTY[place.view]}
                      headingLevel={2}
                      icon={<CalendarDays aria-hidden="true" />}
                      primaryAction={
                        place.view === "upcoming" || place.view === "drafts" ? (
                          <Button onClick={createNew}>New event</Button>
                        ) : undefined
                      }
                    />
                  )
                )}
              </>
            )}
          </>
        )}
      </div>
      {together && work.account && (
        <HostedDraft
          session={session}
          account={work.account}
          source={together}
          close={() => setTogether(undefined)}
          submitting={submitting.current}
          created={(card, open) => {
            work.update(card.url, card);
            if (open) go({ view: "drafts", event: card.url });
          }}
        />
      )}
      {!open && !creating && !together && (
        <CreateButton label="New event" place="phone" onClick={createNew} />
      )}
      {creating && (
        <EventForm
          session={session}
          key={creating.id}
          onClose={() => {
            if (!submitting.current.has(creating.id)) forget();
            setCreating(undefined);
          }}
          template={creating.template}
          copy={creating.copy}
          invitees={creating.invitees}
          kept={
            creating.kept
              ? {
                  send: creating.send,
                  schedule: creating.schedule,
                  toEmail: creating.toEmail,
                  onRestart: () => {
                    forget();
                    create();
                  },
                }
              : undefined
          }
          onEdit={(form) => keepForm(session.webId, { ...form, id: creating.id })}
          onSave={async (data, { added, send }, isOpen) => {
            const current = sessionGuard(session);
            const { id } = creating;
            let saved: Invitation;
            submitting.current.add(id);
            try {
              saved = await controller.submit(data, { added, removed: [] }, undefined, id);
            } catch (error) {
              if (!current()) return;
              if (!(error instanceof PublicationError)) throw error;
              forget();
              // The event is in the pod: only sharing it failed, which its own page can repeat.
              toast.error(error.message);
              await controller.refresh();
              if (current() && isOpen())
                go({
                  view: error.draftRestored ? "drafts" : "upcoming",
                  event: controller.addressOf(id),
                });
              return undefined;
            } finally {
              submitting.current.delete(id);
            }
            if (!current()) return;
            forget();
            const draft = saved.publication === "draft";
            if (isOpen()) go({ view: draft ? "drafts" : "upcoming", event: saved.url });
            if (send && !draft) void sendInvitations(controller, saved, added, session);
            return saved;
          }}
        />
      )}
    </AppFrame>
  );
}

function InvitedList({
  invited,
  loading,
  now,
  onHide,
  offers,
}: {
  invited: ReturnType<typeof useInvited>;
  loading: boolean;
  now: Date;
  onHide(row: InvitedRow): void;
  offers: React.ReactNode[];
}) {
  const { rows, status, refresh } = invited;
  return (
    <>
      {status === "error" && (
        <ErrorState error="unreachable" actions={{ retry: refresh }}>
          <p>Your inbox couldn't be read, so new invitations may be missing here.</p>
        </ErrorState>
      )}
      {rows.length || offers.length ? (
        <div className="ev-cards">
          {offers}
          {rows.map((row) => (
            <InvitedCard
              key={row.url}
              row={row}
              now={now}
              href={eventsHref({ view: "invited", invitation: row.url })}
              onHide={() => onHide(row)}
            />
          ))}
        </div>
      ) : loading || status === "loading" ? (
        <LoadingSkeleton preset="list" />
      ) : (
        status === "ready" && (
          <EmptyState
            {...EMPTY.invited}
            headingLevel={2}
            icon={<CalendarDays aria-hidden="true" />}
          />
        )
      )}
    </>
  );
}

function SessionGate() {
  const state = usePodSessionState();
  if (state.status !== "ready")
    return (
      <Opening>
        {state.status === "loading" ? (
          <LoadingSkeleton preset="list" />
        ) : state.status === "error" ? (
          <ErrorState error="unreachable" />
        ) : (
          <EmptyState
            title="Sign in to see your events"
            body="You can still open an invitation link and reply as a guest."
          />
        )}
      </Opening>
    );
  return (
    <EventsProvider
      key={`${state.session.webId}:${state.session.storageUrl}`}
      session={state.session}
    >
      <EventsWorkspace />
    </EventsProvider>
  );
}
export function EventsApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Suspense fallback={<LoadingSkeleton preset="list" />}>
          <SessionGate />
        </Suspense>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
