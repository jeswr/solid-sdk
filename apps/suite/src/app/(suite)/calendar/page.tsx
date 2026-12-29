// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5

import { Suspense } from "react";
import { CalendarIndexRedirect } from "@/apps/calendar/components/calendar-index";
import { LoadingSkeleton } from "@/components/page-skeleton";

/** Opens the default view chosen in Calendar settings (stored on this device). */
export default function CalendarIndex() {
  return (
    <Suspense fallback={<LoadingSkeleton preset="grid" />}>
      <CalendarIndexRedirect />
    </Suspense>
  );
}
