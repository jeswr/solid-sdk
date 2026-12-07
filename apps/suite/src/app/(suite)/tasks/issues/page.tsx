// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { Suspense } from "react";
import { IssuesView } from "@/apps/tasks/components/issues/issues-view";
export const metadata = { title: "Team · Tasks · Solid Suite" };
export default function IssuesPage() {
  return (
    <Suspense>
      <IssuesView />
    </Suspense>
  );
}
