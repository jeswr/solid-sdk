// AUTHORED-BY Claude Opus 5.6
"use client";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import type { AccountSummary } from "../lib/data/accounts";
import { useMoney } from "../state/money-context";
import { AccountDialog } from "./money-forms";
import { type EntryKind, TransactionDialog } from "./transaction-dialog";

type Start = { account?: AccountSummary | undefined; kind?: EntryKind };
const Context = createContext<(start?: Start) => void>(() => {});

/** The one "Add transaction" sheet, opened from anywhere in Money. */
export function AddTransactionProvider({ children }: { children: ReactNode }) {
  const { accounts } = useMoney();
  const [start, setStart] = useState<Start>();
  const [first, setFirst] = useState(false);
  const none = !accounts.length;
  const open = useCallback(
    (value: Start = {}) => {
      // A transaction needs an account, so the first one is asked for instead.
      if (none) setFirst(true);
      else setStart(value);
    },
    [none],
  );
  return (
    <Context value={open}>
      {children}
      <TransactionDialog
        open={Boolean(start)}
        onOpenChange={(value) => {
          if (!value) setStart(undefined);
        }}
        account={start?.account}
        kind={start?.kind ?? "out"}
      />
      <AccountDialog open={first} onOpenChange={setFirst} />
    </Context>
  );
}
export const useAddTransaction = () => useContext(Context);
