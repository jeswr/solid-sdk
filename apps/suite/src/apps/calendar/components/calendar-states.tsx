// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { Button, EmptyState, ErrorState } from "@jeswr/suite-ui";
import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { dateLocale } from "@/lib/dates";
import { useConnectionState } from "@/shell/sync/connection-state";
import { OFFLINE_PAGE } from "@/shell/sync/offline-words";
import { deviceOffline } from "../state/offline-cache";
import { addDays, type CalendarView, calendarHref, localDate } from "../state/view";
import { CalendarImportButton } from "./calendar-transfer";

export function CalendarFirstRun({ date, view }: { date: string; view: CalendarView }) {
  const query = new URLSearchParams({
    d: date,
    return: calendarHref(view, date),
  });
  return (
    <EmptyState
      headingLevel={2}
      title="Your calendar starts here"
      body="Keep your plans together. Add your first event, or import an .ics file from another calendar."
      icon={<CalendarDays size={24} aria-hidden="true" />}
      primaryAction={
        <Button asChild>
          <Link href={`/calendar/e/new?${query}`}>New event</Link>
        </Button>
      }
      secondaryAction={<CalendarImportButton />}
    />
  );
}

export function CalendarEmptyRange({ from, to }: { from: string; to: string }) {
  const format = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium" });
  return (
    <EmptyState
      headingLevel={2}
      title="Nothing scheduled"
      body={`There are no events from ${format.format(localDate(from))} to ${format.format(localDate(addDays(to, -1)))}.`}
      icon={<CalendarDays size={24} aria-hidden="true" />}
    />
  );
}

/**
 * A failed load, named by its category: only a network failure is described as a connection
 * problem (PR 616 review F7). Retry is always offered, since a reload can fix any of them.
 */
export function CalendarLoadError({ error, retry }: { error: unknown; retry: () => void }) {
  const connection = useConnectionState();
  const category = classifyError(error);
  // Offline with no saved copy: waiting for the connection is all there is to do.
  if ((category === "unreachable" || category === "offline") && deviceOffline(connection))
    return <EmptyState variant="not-available-offline" body={OFFLINE_PAGE} onRetry={retry} />;
  if (category === "unreachable" || category === "offline")
    return (
      <ErrorState error="unreachable" actions={{ retry }} headingLevel={2}>
        <p>We couldn't load your calendar. Check your connection and try again.</p>
      </ErrorState>
    );
  return (
    <ErrorState error={category} headingLevel={2}>
      <p>We couldn't load your calendar.</p>
      <Button onClick={retry}>Retry</Button>
    </ErrorState>
  );
}
