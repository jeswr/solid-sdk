// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { MoneyOpening } from "@/apps/money/components/money-states";
import { OverviewScreen } from "@/apps/money/components/overview";
export default function Page() {
  return (
    <Suspense fallback={<MoneyOpening />}>
      <OverviewScreen />
    </Suspense>
  );
}
