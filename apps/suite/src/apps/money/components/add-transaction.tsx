// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { type AccountSummary, isOpen } from "../lib/data/accounts";
import { useMoney } from "../state/money-context";
import { AccountDialog } from "./money-forms";
import { type EntryKind, TransactionDialog } from "./transaction-dialog";

type Start = { account?: AccountSummary | undefined; kind?: EntryKind; quick?: boolean };
const Context = createContext<(start?: Start) => void>(() => {});

/** The one "Add transaction" sheet, opened from anywhere in Money. */
export function AddTransactionProvider({ children }: { children: ReactNode }) {
  const { accounts, status } = useMoney();
  // Asked for while the accounts were still loading: it opens once they are known.
  const [asked, setAsked] = useState<Start>();
  const [start, setStart] = useState<Start>();
  const [first, setFirst] = useState(false);
  const loading = status === "loading";
  const none = !accounts.some(isOpen);
  const open = useCallback(
    (value: Start = {}) => {
      // A transaction needs an account, so the first one is asked for instead.
      if (loading) setAsked(value);
      else if (none) setFirst(true);
      else setStart(value);
    },
    [loading, none],
  );
  useEffect(() => {
    if (!asked || loading) return;
    setAsked(undefined);
    // When Money couldn't open, its own message says so.
    if (status !== "error") open(asked);
  }, [asked, loading, status, open]);
  return (
    <Context value={open}>
      {children}
      <TransactionDialog
        open={Boolean(start)}
        onOpenChange={(value) => {
          if (!value) setStart(undefined);
        }}
        account={start?.account}
        quick={start?.quick ?? false}
        kind={start?.kind ?? "out"}
      />
      <AccountDialog open={first} onOpenChange={setFirst} />
    </Context>
  );
}
export const useAddTransaction = () => useContext(Context);
