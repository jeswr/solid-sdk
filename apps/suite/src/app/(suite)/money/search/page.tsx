// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Suspense } from "react";
import { TransactionsScreen } from "@/apps/money/components/ledger";
import { MoneyOpening } from "@/apps/money/components/money-states";
export default function Page() {
  return (
    <Suspense fallback={<MoneyOpening />}>
      <TransactionsScreen />
    </Suspense>
  );
}
