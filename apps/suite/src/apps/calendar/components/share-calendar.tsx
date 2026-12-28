// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useMemo } from "react";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { useCalendarState } from "../state/calendar-context";
import { sharedCalendarHref } from "../state/shared-link";
import { CalendarSharingAdapter } from "../state/sharing";
import type { CalendarInfo } from "../state/view";

/** Shares one of the person's own calendars, with every event in it. */
export function ShareCalendar({
  calendar,
  onClose,
}: {
  calendar: CalendarInfo;
  onClose: () => void;
}) {
  const { session, checkAudience } = useCalendarState();
  const { url, container, title } = calendar;
  const adapter = useMemo(
    () => new CalendarSharingAdapter(session, container),
    [session, container],
  );
  return (
    <ShareDialog
      open
      onOpenChange={onClose}
      url={url}
      name={title}
      kind="folder"
      adapter={adapter}
      caps={wacShareCapabilities}
      groupSession={session}
      groupTargets={[url, container]}
      suiteHref={new URL(sharedCalendarHref(url), window.location.href).href}
      onSaved={() => void checkAudience(calendar, true)}
      notice={
        <>
          <p>
            People see every event in {title}, now and later, with its place, description and
            reminders. Your other calendars stay private.
          </p>
          <p>
            Editors can also add, change and delete events. An event you shared separately keeps its
            own access.
          </p>
        </>
      }
    />
  );
}
