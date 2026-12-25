// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useCalendarState } from "../state/calendar-context";
import { hostedFolder } from "../state/hosted-events";
import type { CalendarInfo } from "../state/view";
import { ColourDialog } from "./shared-calendars";

/** What can be done with the events the person hosts, as a layer of the calendar. */
export function HostedCalendarMenu({ calendar }: { calendar: CalendarInfo }) {
  const { setPrefs } = useCalendarState();
  const [colouring, setColouring] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" label={`${calendar.title} calendar menu`}>
            <MoreHorizontal aria-hidden="true" size={18} />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem asChild>
            <Link href="/events">Open Events</Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setColouring(true)}>Change colour…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {colouring && (
        <ColourDialog
          title={calendar.title}
          colour={calendar.colour}
          save={async (hostedColour) => setPrefs((current) => ({ ...current, hostedColour }))}
          onClose={() => setColouring(false)}
        />
      )}
    </>
  );
}
/** Said only when hosted events may be missing; the calendar itself goes on without them. */
export function HostedNotice() {
  const { hosted, prefs, reload, session } = useCalendarState();
  if (!hosted.problem || prefs.hidden.includes(hostedFolder(session.storageUrl))) return null;
  return (
    <div className="cal-warning" role="status">
      <p>{hosted.problem}</p>
      <Button variant="ghost" onClick={reload}>
        Retry
      </Button>
    </div>
  );
}
