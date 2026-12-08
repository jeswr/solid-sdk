// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { notFound } from "next/navigation";
import { usePageRouteParams } from "../../../lib/route-params";
import { isView } from "../state/view";
import { CalendarIndexRedirect } from "./calendar-index";
import { CalendarScreen } from "./calendar-views";
import { CalendarEditorRoute } from "./event-editor";

export function NativeCalendarView() {
  const params = usePageRouteParams<{ view: string }>("/calendar/[view]");
  if (!params) return <LoadingSkeleton preset="grid" />;
  if (!isView(params.view)) notFound();
  return <CalendarScreen view={params.view} />;
}

/** The export cannot read request searchParams on the server; the index redirects on the client. */
export function NativeCalendarIndex() {
  return <CalendarIndexRedirect />;
}

/** Reads the event ref on the client, so the native export's placeholder page works too. */
export function EventRoute() {
  const params = usePageRouteParams<{ ref: string }>("/calendar/e/[ref]");
  if (!params) return <LoadingSkeleton preset="detail" />;
  return <CalendarEditorRoute eventRef={params.ref} />;
}
