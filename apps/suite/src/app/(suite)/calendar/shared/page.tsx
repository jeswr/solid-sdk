// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { SharedCalendarPage } from "@/apps/calendar/components/shared-calendar";
import { LoadingSkeleton } from "@/components/page-skeleton";
export default function SharedPage() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <SharedCalendarPage />
    </Suspense>
  );
}
