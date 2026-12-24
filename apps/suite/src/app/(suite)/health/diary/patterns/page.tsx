// AUTHORED-BY Codex GPT-6.1-Sol

import { Suspense } from "react";
import { DiaryPatterns } from "@/apps/health/components/diary-patterns";
import { LoadingSkeleton } from "@/components/page-skeleton";
export default function DiaryPatternsPage() {
  return (
    <Suspense fallback={<LoadingSkeleton label="Loading diary patterns" />}>
      <DiaryPatterns />
    </Suspense>
  );
}
