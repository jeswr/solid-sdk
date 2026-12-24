// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { StarredRoute } from "@/apps/chat/components/starred";
export default function StarredPage() {
  return (
    <Suspense>
      <StarredRoute />
    </Suspense>
  );
}
