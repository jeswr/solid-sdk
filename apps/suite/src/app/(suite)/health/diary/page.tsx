// AUTHORED-BY Codex GPT-6.1-Sol

import { Suspense } from "react";
import { DiaryView } from "@/apps/health/components/diary-view";
import { LoadingSkeleton } from "@/components/page-skeleton";
export default function DiaryPage() {
  return (
    <Suspense fallback={<LoadingSkeleton label="Loading diary" />}>
      <DiaryView />
    </Suspense>
  );
}
