// AUTHORED-BY Claude Opus 5.6
import { LoadingSkeleton } from "@jeswr/suite-ui";
import { Suspense } from "react";
import { SharedCalendarPage } from "@/apps/calendar/components/shared-calendar";
export default function SharedPage() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <SharedCalendarPage />
    </Suspense>
  );
}
