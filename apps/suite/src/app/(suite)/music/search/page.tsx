// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5

import { Suspense } from "react";
import { MusicSearchRoute } from "@/apps/music/components/native-routes";
import { LoadingSkeleton } from "@/components/page-skeleton";
export default function Page() {
  return (
    <Suspense fallback={<LoadingSkeleton label="Loading Music search" preset="table" />}>
      <MusicSearchRoute />
    </Suspense>
  );
}
