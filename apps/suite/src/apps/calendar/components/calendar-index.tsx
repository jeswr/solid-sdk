// AUTHORED-BY Claude Opus 5.5
"use client";
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { calendarEntryHref, useDefaultView } from "../state/default-view";

/**
 * `/calendar`: opens the default view chosen in Calendar settings, keeping a requested date.
 * Client-side, because the setting lives on this device (and the export has no server).
 */
export function CalendarIndexRedirect() {
  const router = useRouter();
  const date = useSearchParams().get("d");
  const [view] = useDefaultView();
  useEffect(() => {
    router.replace(calendarEntryHref(view, date));
  }, [router, date, view]);
  return <LoadingSkeleton preset="grid" />;
}
