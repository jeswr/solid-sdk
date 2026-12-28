// AUTHORED-BY Codex GPT-6.1-Sol

import { Suspense } from "react";
import { CalendarSearch } from "@/apps/calendar/components/calendar-views";
import { LoadingSkeleton } from "@/components/page-skeleton";
export default function SearchPage() {
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <CalendarSearch />
    </Suspense>
  );
}
