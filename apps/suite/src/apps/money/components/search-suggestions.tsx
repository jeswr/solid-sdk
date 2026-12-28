// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Transaction } from "@jeswr/solid-money";
import { toast } from "@jeswr/suite-ui";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { decodeRef } from "@/lib/refs";
import type { SearchResult } from "@/shell/lib/search-results";
import { accountHref, categoryHref, OPEN_PARAM, payeeHref, transactionHref } from "../lib/address";
import { isTransfer } from "../lib/data/figures";
import { type Found, finder, nameOfTransaction } from "../lib/data/find";
import { transactionKey } from "../lib/data/ledger";
import { useIncompleteFigures, useMoney } from "../state/money-context";
import { closedText } from "./format";
import { amountText } from "./money-forms";
import { TransactionDialog } from "./transaction-dialog";
import { readOnly } from "./transaction-list";

/** Civil dates at midday where the person is, so that each shows as the day it is. */
const middayOf = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00`);

/** What Money has that matches, for the header's search box: each leads to the thing itself. */
export function useMoneySuggestions(): (query: string) => readonly SearchResult[] {
  const { accounts, categories, transactions, session } = useMoney();
  const withheld = useIncompleteFigures().balances;
  return useMemo(() => {
    const find = finder(accounts, categories, transactions);
    const names = new Map(accounts.map((account) => [account.id, account.label]));
    const about = { type: "data", app: "money", owner: session.webId } as const;
    const show = (found: Found): SearchResult => {
      switch (found.kind) {
        case "account": {
          const { account } = found;
          return {
            ...about,
            id: account.id,
            title: account.label,
            detail: account.closed
              ? closedText(account)
              : withheld
                ? "Account"
                : `Account · ${amountText(account.currentBalance, account.currency)}`,
            href: accountHref(account.id),
          };
        }
        case "category": {
          const { id, label, parent } = found.category;
          const under = categories.find((row) => row.id === parent)?.label;
          return {
            ...about,
            id,
            title: label,
            detail: under ? `Category in ${under}` : "Category",
            href: categoryHref(id),
          };
        }
        case "payee": {
          const { name, count } = found.payee;
          return {
            ...about,
            id: `payee ${name}`,
            title: name,
            detail: `${count.toLocaleString()} transactions`,
            href: payeeHref(name),
          };
        }
        case "transaction": {
          const { row } = found;
          const title = nameOfTransaction(row, names);
          const amount = amountText(row.amount, row.currency);
          return {
            ...about,
            id: row.id,
            title,
            detail: isTransfer(row)
              ? `Transfer · ${amount.replace("-", "")}`
              : [`${row.amount.startsWith("-") ? "" : "+"}${amount}`, names.get(row.account)]
                  .filter(Boolean)
                  .join(" · "),
            modified: middayOf(row.postingTime),
            // One that Money can't change has no sheet, so the list shows it.
            href: readOnly(row) ? payeeHref(title) : transactionHref(row.id, title),
          };
        }
      }
    };
    return (query) => find(query).map(show);
  }, [accounts, categories, transactions, session, withheld]);
}

/**
 * Opens the transaction that the address asks for. The sheet belongs to the app, so it stays when
 * the request leaves the address: a reload or Back doesn't open it again.
 */
export function AskedTransaction() {
  const { status, transactions } = useMoney();
  const asked = useSearchParams().get(OPEN_PARAM);
  const [row, setRow] = useState<Transaction>();
  useEffect(() => {
    if (!asked || status === "loading" || status === "error") return;
    const address = new URLSearchParams(window.location.search);
    address.delete(OPEN_PARAM);
    const rest = address.toString();
    window.history.replaceState(null, "", rest ? `?${rest}` : window.location.pathname);
    let id: string | undefined;
    try {
      id = decodeRef(asked);
    } catch {
      // Not an address that Money made.
    }
    const own = transactions.filter(
      // One that has another date by now kept the end of its address.
      (one) => id !== undefined && transactionKey(one.id) === transactionKey(id),
    );
    const found = own.find((one) => one.id === id) ?? own[0];
    if (!found) toast.message("That transaction isn't in Money any more.");
    else if (!readOnly(found)) setRow(found);
  }, [asked, status, transactions]);
  return (
    <TransactionDialog
      open={Boolean(row)}
      transaction={row}
      onOpenChange={(open) => {
        if (!open) setRow(undefined);
      }}
    />
  );
}
