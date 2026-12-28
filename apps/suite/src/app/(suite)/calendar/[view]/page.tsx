// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CalendarScreen } from "@/apps/calendar/components/calendar-views";
import { isView } from "@/apps/calendar/state/view";
import { LoadingSkeleton } from "@/components/page-skeleton";

export const dynamicParams = true;
// Native staging replaces this file with its own placeholder-param page.
export function generateStaticParams() {
  return [];
}

export default async function CalendarViewPage({ params }: { params: Promise<{ view: string }> }) {
  const { view } = await params;
  if (!isView(view)) notFound();
  return (
    <Suspense fallback={<LoadingSkeleton preset="grid" />}>
      <CalendarScreen view={view} />
    </Suspense>
  );
}
