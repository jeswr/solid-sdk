// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useForeignOwner } from "@/apps/drive/state/foreign-owner";
import { OpenSharedLink } from "@/components/open-shared-link";
import { AddressRefused, OtherPodFailure, WrongItem } from "@/components/other-pod-failure";
import { useCalendarState } from "../state/calendar-context";
import { loadRange } from "../state/repository";
import {
  loadSharedCalendar,
  type OpenedCalendar,
  SharedLinkError,
  sharedAddress,
  sharedAddresses,
} from "../state/shared";
import { localZone } from "../state/time-zone";
import { addDays, dateKey, localDate, type Occurrence, sharedOwner } from "../state/view";
import { Agenda } from "./calendar-views";
import { useRemoveShared } from "./shared-calendars";

/** How far ahead the page looks. */
const DAYS = 60;
type Opened =
  | { status: "loading" }
  | { status: "failed"; error: unknown }
  | ({ status: "open" } & OpenedCalendar);
type Events = { events: Occurrence[]; incomplete: boolean } | undefined;
const BACK = (
  <Button asChild variant="outline">
    <Link href="/calendar">Open your calendar</Link>
  </Button>
);

/** Another person's calendar, opened from the link they sent. */
export function SharedCalendarPage() {
  const { session } = useCalendarState();
  const url = sharedAddress(useSearchParams().get("calendar"));
  if (!url)
    return (
      <EmptyState
        title="This link can't be opened"
        body="Part of it may be missing. Ask for a new link."
        primaryAction={BACK}
      />
    );
  if (url.startsWith(session.storageUrl))
    return (
      <EmptyState
        title="This is your own calendar"
        body="People you shared it with can open this link. You can change who that is with Share, in the calendar's menu."
        primaryAction={BACK}
      />
    );
  return <SharedCalendar key={url} url={url} />;
}
function SharedCalendar({ url }: { url: string }) {
  const { session, shared } = useCalendarState();
  const [opened, setOpened] = useState<Opened>({ status: "loading" });
  const [found, setFound] = useState<Events>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const remove = useRemoveShared();
  const owner = useForeignOwner(session, url, opened.status === "open");
  const row = shared.rows.find((entry) => entry.url === url);
  const today = dateKey(new Date());
  const to = addDays(today, DAYS);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks again, after consent or a retry
  useEffect(() => {
    let live = true;
    setOpened({ status: "loading" });
    setFound(undefined);
    void loadSharedCalendar(session, url).then(
      async (result) => {
        if (!live) return;
        setOpened({ status: "open", ...result });
        const { events, warnings } = await loadRange(
          session,
          [result.calendar],
          localDate(today),
          localDate(to),
          localZone(),
        );
        if (live) setFound({ events, incomplete: warnings.length > 0 });
      },
      (error: unknown) => live && setOpened({ status: "failed", error }),
    );
    return () => {
      live = false;
    };
  }, [session, url, attempt, today, to]);
  const granted = () => {
    shared.agreed([url]);
    setAttempt((n) => n + 1);
  };
  if (opened.status === "loading") return <LoadingSkeleton label="Opening the calendar" />;
  if (opened.status === "failed") {
    const { error } = opened;
    return (
      <>
        <OtherPodFailure
          session={session}
          url={url}
          error={
            error instanceof SharedLinkError
              ? error.reason === "address"
                ? new AddressRefused()
                : new WrongItem()
              : error
          }
          kind="calendar"
          addresses={sharedAddresses(url)}
          back={BACK}
          onGranted={granted}
          onRetry={() => setAttempt((n) => n + 1)}
        />
        {row && (
          <p className="cal-shared-page">
            <Button variant="ghost" onClick={() => void remove(row)}>
              Remove {row.title} from my calendars
            </Button>
          </p>
        )}
      </>
    );
  }
  const { calendar, mayAsk } = opened;
  const { host, canEdit } = calendar.shared;
  const whose = sharedOwner(owner ? { owner, host } : { host });
  const grant = session.mode === "solid" ? session.grantResource : undefined;
  // Until it is on the person's list, its events are only looked at.
  const shown = row?.calendar ?? {
    ...calendar,
    shared: { ...calendar.shared, ...(owner ? { owner } : {}), canEdit: false },
  };
  return (
    <div className="cal-shared-page">
      <header>
        <h1 dir="auto" className="cal-page-title">
          {calendar.title}
        </h1>
        <p className="cal-muted">
          From {whose}. {canEdit ? "You can view and change it." : "You can view it."}
        </p>
      </header>
      {row ? (
        <p>
          It is in your calendars, under Shared with me.{" "}
          <Button variant="ghost" onClick={() => void remove(row)}>
            Remove from my calendars
          </Button>
        </p>
      ) : (
        <div>
          <Button
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void shared
                .add({
                  url,
                  title: calendar.title,
                  colour: calendar.colour,
                  ...(owner ? { owner } : {}),
                })
                .then(
                  () => toast(`Added '${calendar.title}' to your calendars`),
                  () => toast.error("Couldn't add this calendar. Please try again."),
                )
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Adding…" : "Add to my calendars"}
          </Button>
          <p className="cal-muted">
            {canEdit
              ? "Add it to see its events beside yours, and to change them."
              : "Add it to see its events beside yours."}
          </p>
        </div>
      )}
      {mayAsk && grant && (
        <details className="cal-shared-ask">
          <summary>Were you asked to help keep this calendar?</summary>
          <p>
            You opened it without your account. To change its events, open it with your account.
          </p>
          <OpenSharedLink
            grant={grant}
            addresses={sharedAddresses(url)}
            kind="calendar"
            keep={{ session, item: { url, kind: "calendar" } }}
            onGranted={granted}
          />
        </details>
      )}
      <h2>Next {DAYS} days</h2>
      {found ? (
        <>
          {found.incomplete && <p role="status">Some events couldn't be loaded.</p>}
          <Agenda
            events={found.events.map((event) => ({ ...event, calendar: shown }))}
            tasks={[]}
            from={today}
            to={to}
            incomplete={found.incomplete}
          />
        </>
      ) : (
        <LoadingSkeleton label="Loading events" />
      )}
    </div>
  );
}
